import ExpoModulesCore
import NativeMatrixCore
import Security
import Intents
import UserNotifications
import UIKit
import ExpoNotifications
import QuickLook

// Forwards native -> RN events from the Rust sync loop to the Expo `onEvent` channel.
final class ExpoEventSink: EventSink, @unchecked Sendable {
  private let forward: (String, String) -> Void
  init(_ forward: @escaping (String, String) -> Void) { self.forward = forward }
  func emit(name: String, dataJson: String) { forward(name, dataJson) }
}

// Data source for an in-app QuickLook preview of a single local file. QLPreviewController's
// `dataSource` is weak, so the module retains an instance of this for the preview's lifetime.
final class FilePreviewSource: NSObject, QLPreviewControllerDataSource {
  private let url: URL
  init(url: URL) { self.url = url }
  func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
    url as NSURL
  }
}

// Phase 0 shell for the native matrix-rust-sdk bridge. See src/crypto/NATIVE_CRYPTO_PLAN.md.
//
// Surface (transport-agnostic, mirrors the retired WebView JSON-RPC protocol):
//   - AsyncFunction "call"(method, paramsJson) -> resultJson   (the ~90 RPC handlers)
//   - Event "onEvent" { name, dataJson }                       (sync/timeline/crypto pushes)
//
// Only `ping` is wired today; the real handlers land once the matrix-rust-sdk
// UniFFI bindings are integrated (Phase 1).
// Conforms to expo-notifications' NotificationDelegate so it can service the message
// notification's Reply / Mute long-press actions when the app is killed (see didReceive).
public class NativeMatrixModule: Module, NotificationDelegate {
  public func definition() -> ModuleDefinition {
    Name("NativeMatrix")

    Events("onEvent")

    // Wire the native -> RN event channel once: the Rust sync loop emits through this.
    OnCreate {
      setEventSink(sink: ExpoEventSink { [weak self] name, dataJson in
        self?.sendEvent("onEvent", ["name": name, "dataJson": dataJson])
      })
      // Push the at-rest store-encryption key into the Rust core before any client is
      // built — login/register/resume all open the SQLite store with it.
      if let key = self.storeEncryptionKey() {
        setStoreKey(key: key)
      }
      // Receive notification-action responses (Reply / Mute) so the killed-app path works.
      NotificationCenterManager.shared.addDelegate(self)
    }

    OnDestroy {
      NotificationCenterManager.shared.removeDelegate(self)
    }

    // Delegate to a plain method: a switch this large inside the result-builder
    // closure overwhelms the Swift type-checker ("failed to produce diagnostic").
    AsyncFunction("call") { (method: String, paramsJson: String, promise: Promise) in
      self.handleCall(method: method, paramsJson: paramsJson, promise: promise)
    }

    // Present an in-app QuickLook preview of a local file (PDF/image/doc/…). Resolves once the
    // preview is on screen; rejects if the file is missing or its type can't be previewed. The
    // RN side resolves + decrypts the m.file to a temp file first (resolveFile), then calls this.
    AsyncFunction("previewDocument") { (uri: String, promise: Promise) in
      DispatchQueue.main.async {
        let url = uri.hasPrefix("file://")
          ? (URL(string: uri) ?? URL(fileURLWithPath: uri))
          : URL(fileURLWithPath: uri)
        guard FileManager.default.fileExists(atPath: url.path) else {
          promise.reject("E_NOFILE", "File not found"); return
        }
        guard QLPreviewController.canPreview(url as NSURL) else {
          promise.reject("E_NOPREVIEW", "This file type can’t be previewed"); return
        }
        guard let presenter = Self.topViewController() else {
          promise.reject("E_NOVC", "No view controller to present from"); return
        }
        let source = FilePreviewSource(url: url)
        self.previewSource = source // QLPreviewController.dataSource is weak — retain it
        let controller = QLPreviewController()
        controller.dataSource = source
        presenter.present(controller, animated: true) { promise.resolve(nil) }
      }
    }
  }

  // Retains the current preview's data source (QLPreviewController holds it weakly).
  private var previewSource: FilePreviewSource?

  // The frontmost view controller to present the QuickLook sheet from.
  private static func topViewController() -> UIViewController? {
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
    let keyWindow = windows.first { $0.isKeyWindow } ?? windows.first
    var top = keyWindow?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }

  // The shared App-Group crypto/state store path (same as the appGroupStorePath RPC),
  // injected into the auth handlers so RN's auth flow doesn't have to thread it.
  private func nativeStorePath() -> String? {
    FileManager.default
      .containerURL(forSecurityApplicationGroupIdentifier: "group.chat.bread.app")?
      .appendingPathComponent("matrix-native").path
  }

  // MARK: - Notification action handler (killed-app Reply / Mute)

  // Services the message-notification long-press actions (Reply text input + Mute
  // 1h/8h/always) when the app is KILLED. When the app is alive/backgrounded the RN listener
  // (useMessageNotifications) handles them and this defers via `hasActiveSession()`, so a tap
  // is never processed twice. Builds a transient client against the shared App-Group store
  // (session + store key from the shared Keychain, like the NSE) and sends the reply / sets
  // the mute rule via the *_ext core functions on a background task.
  public func didReceive(
    _ response: UNNotificationResponse, completionHandler: @escaping () -> Void
  ) -> Bool {
    let actionId = response.actionIdentifier
    let isReply = actionId == "reply"
    let isMute = actionId.hasPrefix("mute:")
    guard isReply || isMute else { return false } // not ours — let expo/RN open the room
    if hasActiveSession() { return false }         // app alive → RN handles; avoid double

    let info = response.notification.request.content.userInfo
    // `userText` is a non-optional String; the optionality here is only from the cast.
    let replyText =
      (response as? UNTextInputNotificationResponse)?.userText
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard let roomId = (info["room_id"] as? String) ?? (info["roomId"] as? String),
          !roomId.isEmpty,
          !(isReply && replyText.isEmpty), // empty reply → fall through to opening the app
          let group = sharedAccessGroup(),
          let session = loadNSESession(group: group),
          let storeKey = keychainRead(account: Self.storeKeyAccount, group: group)?
            .base64EncodedString(),
          let storePath = nativeStorePath()
    else {
      return false
    }

    // The core calls block on the network; keep the app alive for the round-trip. expo calls
    // the completionHandler after the delegate fan-out, so we don't call it here.
    var bgTask = UIBackgroundTaskIdentifier.invalid
    bgTask = UIApplication.shared.beginBackgroundTask(withName: "bread.notif.action") {
      if bgTask != .invalid { UIApplication.shared.endBackgroundTask(bgTask); bgTask = .invalid }
    }
    DispatchQueue.global(qos: .userInitiated).async {
      setStoreKey(key: storeKey)
      do {
        if isReply {
          _ = try sendMessageExt(
            baseUrl: session.baseUrl, userId: session.userId, deviceId: session.deviceId,
            accessToken: session.accessToken, storePath: storePath, roomId: roomId, body: replyText,
            refreshToken: session.refreshToken)
        } else {
          _ = try setRoomMutedExt(
            baseUrl: session.baseUrl, userId: session.userId, deviceId: session.deviceId,
            accessToken: session.accessToken, storePath: storePath, roomId: roomId, muted: true,
            refreshToken: session.refreshToken)
          // Record the local expiry so RN lifts a timed mute on schedule + reflects it in-app.
          try? recordPendingMute(
            storePath: storePath, roomId: roomId, untilMs: Self.muteUntilMs(actionId))
        }
      } catch {
        // Best-effort: nothing to surface from a background action.
      }
      if bgTask != .invalid { UIApplication.shared.endBackgroundTask(bgTask); bgTask = .invalid }
    }
    return true // we own this response
  }

  private struct NSESession {
    let baseUrl: String, userId: String, deviceId: String, accessToken: String
    // Persisted by persistSessionForNSE; empty when the server issues no refresh token. Needed
    // so a killed-app Reply/Mute can refresh an access token that expired while the app was gone.
    let refreshToken: String
  }

  private func loadNSESession(group: String) -> NSESession? {
    guard let data = keychainRead(account: Self.nseSessionAccount, group: group),
          let s = try? JSONSerialization.jsonObject(with: data) as? [String: String],
          let baseUrl = s["baseUrl"], let userId = s["userId"],
          let deviceId = s["deviceId"], let accessToken = s["accessToken"] else {
      return nil
    }
    return NSESession(
      baseUrl: baseUrl, userId: userId, deviceId: deviceId, accessToken: accessToken,
      refreshToken: s["refreshToken"] ?? "")
  }

  // "mute:1h" → now+1h, "mute:8h" → now+8h, anything else ("mute:always") → 0 (permanent).
  private static func muteUntilMs(_ actionId: String) -> Int64 {
    let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
    switch actionId {
    case "mute:1h": return nowMs + 3_600_000
    case "mute:8h": return nowMs + 8 * 3_600_000
    default: return 0
    }
  }

  // MARK: - At-rest hardening: shared Keychain (app ⇄ NSE)
  //
  // The SQLite store-encryption key and the NSE session both live in a Keychain access
  // group shared with the Notification Service Extension, so the NSE can open the same
  // encrypted store and read the session with NO plaintext copy in UserDefaults.
  // Accessibility is AfterFirstUnlockThisDeviceOnly: device-only (never in an iCloud or
  // encrypted backup) AND readable by the NSE on the lock screen after the first unlock.
  // (WhenUnlocked — used for the RN session token, which only the foreground app reads —
  // would block the NSE from decrypting locked-screen pushes, breaking the preview.)
  private static let keychainGroupSuffix = "group.chat.bread.app"
  private static let storeKeyAccount = "store-key-v1"
  private static let nseSessionAccount = "nse-session-v1"

  // Resolve this process's keychain access-group prefix (the Apple team prefix) at
  // runtime by reading back a throwaway item's access group, so the shared-group string
  // never hardcodes the team id.
  private func keychainTeamPrefix() -> String? {
    let probe: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccount as String: "bread.kc.probe",
    ]
    SecItemDelete(probe as CFDictionary)
    var add = probe
    add[kSecValueData as String] = Data("probe".utf8)
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    add[kSecReturnAttributes as String] = true
    var result: CFTypeRef?
    let status = SecItemAdd(add as CFDictionary, &result)
    defer { SecItemDelete(probe as CFDictionary) }
    guard status == errSecSuccess,
          let attrs = result as? [String: Any],
          let group = attrs[kSecAttrAccessGroup as String] as? String else {
      return nil
    }
    return group.components(separatedBy: ".").first
  }

  private func sharedAccessGroup() -> String? {
    guard let prefix = keychainTeamPrefix() else { return nil }
    return "\(prefix).\(Self.keychainGroupSuffix)"
  }

  private func keychainRead(account: String, group: String) -> Data? {
    let q: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccount as String: account,
      kSecAttrAccessGroup as String: group,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess else { return nil }
    return out as? Data
  }

  @discardableResult
  private func keychainWrite(account: String, group: String, data: Data) -> Bool {
    let base: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccount as String: account,
      kSecAttrAccessGroup as String: group,
    ]
    SecItemDelete(base as CFDictionary)
    var add = base
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
  }

  // The SQLite store passphrase: 32 random bytes generated once, kept in the shared
  // Keychain, returned base64. The same bytes on every launch AND in the NSE ⇒ both open
  // the same encrypted store. Not derived from the PIN; never logged.
  private func storeEncryptionKey() -> String? {
    guard let group = sharedAccessGroup() else { return nil }
    if let existing = keychainRead(account: Self.storeKeyAccount, group: group) {
      return existing.base64EncodedString()
    }
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
      return nil
    }
    let key = Data(bytes)
    guard keychainWrite(account: Self.storeKeyAccount, group: group, data: key) else { return nil }
    return key.base64EncodedString()
  }

  // Persist the native session into the shared Keychain so the NSE can restore it and
  // decrypt an event_id_only push while the app is killed. Best-effort (a failure here
  // only degrades notifications to generic text; it must never fail the auth flow). Also
  // purges the legacy plaintext UserDefaults copy from earlier builds.
  private func persistSessionForNSE(baseUrl: String, userId: String, deviceId: String, accessToken: String, refreshToken: String = "") {
    guard !accessToken.isEmpty, let group = sharedAccessGroup(),
          let data = try? JSONSerialization.data(withJSONObject: [
            "baseUrl": baseUrl, "userId": userId, "deviceId": deviceId,
            "accessToken": accessToken, "refreshToken": refreshToken,
          ]) else { return }
    keychainWrite(account: Self.nseSessionAccount, group: group, data: data)
    UserDefaults(suiteName: "group.chat.bread.app")?.removeObject(forKey: "session")
  }

  // Same, from a native{Login,Register} result JSON ({userId, deviceId, accessToken, refreshToken}).
  private func persistSessionForNSE(fromResult result: String, baseUrl: String) {
    guard let d = result.data(using: .utf8),
          let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return }
    persistSessionForNSE(
      baseUrl: baseUrl,
      userId: (o["userId"] as? String) ?? "",
      deviceId: (o["deviceId"] as? String) ?? "",
      accessToken: (o["accessToken"] as? String) ?? "",
      refreshToken: (o["refreshToken"] as? String) ?? "")
  }

  private func handleCall(method: String, paramsJson: String, promise: Promise) {
      switch method {
      case "login", "register", "restoreSession", "logout":
        // Auth flow: native owns the session; the store path is computed here.
        DispatchQueue.global(qos: .userInitiated).async {
          do {
            let p = (try? JSONSerialization.jsonObject(with: Data(paramsJson.utf8))) as? [String: Any] ?? [:]
            guard let sp = self.nativeStorePath() else {
              promise.reject("E_NOGROUP", "App Group container unavailable")
              return
            }
            switch method {
            case "login":
              guard let baseUrl = p["baseUrl"] as? String, let username = p["username"] as? String, let password = p["password"] as? String else {
                promise.reject("E_BADARGS", "login: missing params"); return
              }
              let result = try nativeLogin(baseUrl: baseUrl, username: username, password: password, storePath: sp)
              self.persistSessionForNSE(fromResult: result, baseUrl: baseUrl)
              promise.resolve(result)
            case "register":
              guard let baseUrl = p["baseUrl"] as? String, let username = p["username"] as? String, let password = p["password"] as? String, let token = p["token"] as? String else {
                promise.reject("E_BADARGS", "register: missing params"); return
              }
              let result = try nativeRegister(baseUrl: baseUrl, username: username, password: password, token: token, storePath: sp)
              self.persistSessionForNSE(fromResult: result, baseUrl: baseUrl)
              promise.resolve(result)
            case "restoreSession":
              guard let baseUrl = p["baseUrl"] as? String, let userId = p["userId"] as? String, let deviceId = p["deviceId"] as? String, let accessToken = p["accessToken"] as? String else {
                promise.reject("E_BADARGS", "restoreSession: missing params"); return
              }
              let refreshToken = (p["refreshToken"] as? String) ?? ""
              try resumeSession(baseUrl: baseUrl, userId: userId, deviceId: deviceId, accessToken: accessToken, refreshToken: refreshToken, storePath: sp)
              // Persist the session into the shared Keychain so the NSE can decrypt pushes
              // while the app is killed. (The standalone saveSessionForNSE RPC is orphaned
              // post-flip; doing it here guarantees it runs on every session establishment.)
              self.persistSessionForNSE(baseUrl: baseUrl, userId: userId, deviceId: deviceId, accessToken: accessToken, refreshToken: refreshToken)
              promise.resolve("{\"ok\":true}")
            default: // logout
              promise.resolve(try nativeLogout(storePath: sp))
            }
          } catch { promise.reject("E_SDK", "\(error)") }
        }
      case "saveSessionForNSE":
        // Persist the session into the shared KEYCHAIN (not UserDefaults) so the NSE can
        // restore it without a plaintext access token on disk. Also purge any legacy
        // UserDefaults copy written by earlier builds.
        let p = (try? JSONSerialization.jsonObject(with: Data(paramsJson.utf8))) as? [String: Any] ?? [:]
        let session: [String: String] = [
          "baseUrl": (p["baseUrl"] as? String) ?? "",
          "userId": (p["userId"] as? String) ?? "",
          "deviceId": (p["deviceId"] as? String) ?? "",
          "accessToken": (p["accessToken"] as? String) ?? "",
          "refreshToken": (p["refreshToken"] as? String) ?? "",
        ]
        guard let group = self.sharedAccessGroup(),
              let data = try? JSONSerialization.data(withJSONObject: session) else {
          promise.reject("E_KEYCHAIN", "unable to persist session for NSE")
          break
        }
        if self.keychainWrite(account: Self.nseSessionAccount, group: group, data: data) {
          // Remove the plaintext token the previous implementation left in UserDefaults.
          UserDefaults(suiteName: "group.chat.bread.app")?.removeObject(forKey: "session")
          promise.resolve("{\"saved\":true}")
        } else {
          promise.reject("E_KEYCHAIN", "keychain write failed")
        }
      case "appGroupStorePath":
        // The shared-container path the app + NSE both open the crypto store from.
        guard let url = FileManager.default.containerURL(
          forSecurityApplicationGroupIdentifier: "group.chat.bread.app"
        ) else {
          promise.reject("E_NOGROUP", "App Group container unavailable (entitlement missing?)")
          break
        }
        let dir = url.appendingPathComponent("matrix-native").path
        if let data = try? JSONSerialization.data(withJSONObject: ["path": dir]),
           let json = String(data: data, encoding: .utf8) {
          promise.resolve(json)
        } else {
          promise.reject("E_JSON", "failed to encode store path")
        }
      case "presentCommNotification":
        // Present an app-alive local notification as an iOS communication notification, so the
        // sender's profile pic (DM) / group image shows as the icon instead of the app icon.
        // RN resolves the avatar to base64 and passes the already-formatted title/body/sound.
        // Falls back to a plain notification if there's no avatar or the intent can't attach.
        guard let data = paramsJson.data(using: .utf8),
              let p = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
          promise.reject("E_JSON", "bad presentCommNotification params")
          break
        }
        let title = p["title"] as? String ?? ""
        let body = p["body"] as? String ?? ""
        let roomId = p["roomId"] as? String ?? ""
        let roomName = p["roomName"] as? String
        let senderId = p["senderId"] as? String ?? ""
        let senderName = p["senderName"] as? String ?? title
        let isDm = p["isDm"] as? Bool ?? false
        let soundName = p["sound"] as? String

        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        // Long-press actions (Reply + mute durations). Registered by the app via
        // setNotificationCategoryAsync; carried through `updating(from:)` below. Defaults to
        // the shared category so the rich in-app notification gets the same actions.
        content.categoryIdentifier = (p["category"] as? String).flatMap { $0.isEmpty ? nil : $0 }
          ?? "breadchat.message"
        // `local: true` marks it as our rich in-app notification for the foreground handler
        // (expo-notifications' delegate), matching the expo-notifications payload; roomId/
        // roomName drive tap-to-open navigation.
        content.userInfo = ["roomId": roomId, "roomName": roomName ?? "", "local": true]
        if let soundName, !soundName.isEmpty {
          content.sound = UNNotificationSound(named: UNNotificationSoundName(soundName))
        } else {
          content.sound = .default
        }

        var finalContent: UNNotificationContent = content
        if let b64 = p["avatarBase64"] as? String,
           let imgData = Data(base64Encoded: b64),
           let cacheDir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first {
          // Communication-notification avatars must be file-backed: INImage(imageData:) is
          // silently ignored by the system and it falls back to the app icon. Write the avatar
          // to Caches (persists while the notification lives) and load it by URL. Keyed by room
          // so it's overwritten, not accumulated.
          let safe = roomId.filter { $0.isLetter || $0.isNumber }
          let avatarURL = cacheDir.appendingPathComponent(
            "bread-notif-\(safe.isEmpty ? UUID().uuidString : safe).jpg"
          )
          try? imgData.write(to: avatarURL)
          let image = INImage(url: avatarURL)
          let handleValue = isDm ? (senderId.isEmpty ? roomId : senderId) : roomId
          let person = INPerson(
            personHandle: INPersonHandle(value: handleValue, type: .unknown),
            nameComponents: nil, displayName: senderName.isEmpty ? (roomName ?? "") : senderName,
            image: image, contactIdentifier: nil, customIdentifier: nil
          )
          let intent = INSendMessageIntent(
            recipients: nil, outgoingMessageType: .outgoingMessageText, content: body,
            speakableGroupName: isDm ? nil : INSpeakableString(spokenPhrase: roomName ?? ""),
            conversationIdentifier: roomId, serviceName: nil, sender: person, attachments: nil
          )
          // The avatar must be set on the intent parameter, not just the INPerson, or the
          // system ignores it: a DM's on the sender, a group's on the conversation name.
          if isDm {
            intent.setImage(image, forParameterNamed: \.sender)
          } else {
            intent.setImage(image, forParameterNamed: \.speakableGroupName)
          }
          let interaction = INInteraction(intent: intent, response: nil)
          interaction.direction = .incoming
          interaction.donate(completion: nil)
          if let updated = try? content.updating(from: intent) {
            finalContent = updated
          }
        }

        let identifier = (p["eventId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
          ?? UUID().uuidString
        let request = UNNotificationRequest(
          identifier: identifier, content: finalContent, trigger: nil
        )
        UNUserNotificationCenter.current().add(request) { err in
          if let err {
            promise.reject("E_NOTIF", "\(err)")
          } else {
            promise.resolve("{\"ok\":true}")
          }
        }
      case "readNsePushOutcomes":
        // The push-decrypt breadcrumbs the NSE wrote to App-Group UserDefaults (it can't reach
        // the app's private SecureStore trail). Returned as a JSON array for the Diagnostics
        // report to merge with the Android/foreground trail. Empty array on any miss.
        let arr = (UserDefaults(suiteName: "group.chat.bread.app")?
          .array(forKey: "breadchat.push.outcomes.nse.v1") as? [[String: Any]]) ?? []
        if let data = try? JSONSerialization.data(withJSONObject: arr),
           let json = String(data: data, encoding: .utf8) {
          promise.resolve(json)
        } else {
          promise.resolve("[]")
        }
      case "nativeSessionStoreExists":
        // Does the native device's crypto/state store still exist on disk? The Keychain session
        // survives an iOS app deletion but this App-Group container dir does NOT, so its absence
        // (with a token still in the Keychain) is the fingerprint of a delete+reinstall. RN uses
        // this to clear the stale token and drop to login. `native-login` mirrors the Rust
        // `native_session_dir` (store path + "/native-login").
        if let sp = self.nativeStorePath() {
          let dir = (sp as NSString).appendingPathComponent("native-login")
          let exists = FileManager.default.fileExists(atPath: dir)
          promise.resolve(exists ? "true" : "false")
        } else {
          // No container ⇒ can't prove a reinstall; report `true` so RN keeps the user signed in.
          promise.resolve("true")
        }
      case "clearSessionForNSE":
        // Remove the NSE's shared-Keychain session copy (written by persistSessionForNSE) so a
        // reinstall doesn't leave a live access token behind. Best-effort; deleting a missing
        // item is fine. The store-encryption key is left alone — it's useless once the store dir
        // it decrypts is gone, and a fresh login mints a new store anyway.
        if let group = self.sharedAccessGroup() {
          let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: Self.nseSessionAccount,
            kSecAttrAccessGroup as String: group,
          ]
          SecItemDelete(q as CFDictionary)
        }
        // Also drop the legacy plaintext UserDefaults copy earlier builds may have left.
        UserDefaults(suiteName: "group.chat.bread.app")?.removeObject(forKey: "session")
        promise.resolve("{\"ok\":true}")
      default:
        // Every other method routes through the shared Rust dispatcher (rpc_call).
        // The ~90-handler table now lives in the core (dispatch.rs) so the Android/
        // desktop shells reuse it instead of re-implementing this switch. Only the
        // handlers above stay here — they touch the OS Keychain / App-Group container.
        DispatchQueue.global(qos: .userInitiated).async {
          do { promise.resolve(try rpcCall(method: method, paramsJson: paramsJson)) }
          catch { promise.reject("E_SDK", "\(error)") }
        }
      }
  }
}
