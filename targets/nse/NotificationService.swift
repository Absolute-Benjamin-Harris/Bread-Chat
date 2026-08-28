import UserNotifications
import Foundation
import Security
import Intents
import NativeMatrixCore

// Decrypts an event_id_only push locally: reads the session + SQLite store-encryption
// key the app wrote to the shared Keychain, opens the shared App-Group crypto store
// (populated by the main app), and decrypts the one event with NO PIN. Any failure
// falls back to the generic "New message" body. See src/crypto/NATIVE_CRYPTO_PLAN.md.
class NotificationService: UNNotificationServiceExtension {
  static let appGroup = "group.chat.bread.app"

  var contentHandler: ((UNNotificationContent) -> Void)?
  var bestAttempt: UNMutableNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    self.contentHandler = contentHandler
    bestAttempt = request.content.mutableCopy() as? UNMutableNotificationContent
    guard let bestAttempt else {
      contentHandler(request.content)
      return
    }

    func finish(
      title: String? = nil,
      body: String,
      mentioned: Bool = false,
      // Communication-notification inputs (avatar as the icon). Absent on the generic
      // fallback path, where we deliver a plain notification.
      avatarPath: String? = nil,
      senderId: String = "",
      senderName: String = "",
      isDm: Bool = false,
      roomName: String? = nil,
      roomId: String = ""
    ) {
      if let title { bestAttempt.title = title }
      bestAttempt.body = body
      // Long-press actions (Reply + mute durations). The category is registered by the app
      // (setNotificationCategoryAsync); the system matches this id to it when displaying.
      bestAttempt.categoryIdentifier = "breadchat.message"
      // An @-mention (direct, via a sub-group, or @Everyone) gets the distinct mention
      // sound even on the lock screen — matching the app-foreground notification. The
      // sound file is bundled in the main app (see app.json / pbxproj: mention.wav).
      if mentioned {
        bestAttempt.sound = UNNotificationSound(named: UNNotificationSoundName("mention.wav"))
      }
      // Upgrade to a communication notification so the sender's profile pic (DM) or the
      // group's image shows as the notification icon. Needs the app's Communication
      // Notifications entitlement; if that's missing, `updating(from:)` throws and we fall
      // back to the plain notification below. `avatarPath` was written by the Rust core.
      if let avatarPath, FileManager.default.fileExists(atPath: avatarPath) {
        // File-backed INImage: INImage(imageData:) is unreliable for communication-notification
        // avatars (system ignores it → falls back to the app icon). The Rust core already wrote
        // this file into the shared container.
        let image = INImage(url: URL(fileURLWithPath: avatarPath))
        // A DM keys the person by the sender; a group's icon is the room image.
        let handleValue = isDm ? (senderId.isEmpty ? roomId : senderId) : roomId
        let display = senderName.isEmpty ? (roomName ?? "") : senderName
        let person = INPerson(
          personHandle: INPersonHandle(value: handleValue, type: .unknown),
          nameComponents: nil, displayName: display, image: image,
          contactIdentifier: nil, customIdentifier: nil
        )
        let intent = INSendMessageIntent(
          recipients: nil,
          outgoingMessageType: .outgoingMessageText,
          content: body,
          speakableGroupName: isDm ? nil : INSpeakableString(spokenPhrase: roomName ?? ""),
          conversationIdentifier: roomId,
          serviceName: nil,
          sender: person,
          attachments: nil
        )
        // The avatar must be set on the intent parameter, not just the INPerson, or the system
        // ignores it: a DM's on the sender, a group's on the conversation name.
        if isDm {
          intent.setImage(image, forParameterNamed: \.sender)
        } else {
          intent.setImage(image, forParameterNamed: \.speakableGroupName)
        }
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        interaction.donate(completion: nil)
        if let updated = try? bestAttempt.updating(from: intent) {
          contentHandler(updated)
          return
        }
      }
      contentHandler(bestAttempt)
    }

    let info = request.content.userInfo
    guard let roomId = info["room_id"] as? String,
          let eventId = info["event_id"] as? String else {
      Self.recordOutcome(ids: false, decrypted: false, reason: "no room/event id in push")
      finish(body: "New message")
      return
    }
    // Resolve the shared Keychain group, restore the session, and read the store key the
    // app wrote there. Any miss falls back to the generic push text (never leaks state).
    guard let group = Self.sharedAccessGroup(),
          let session = Self.loadSession(group: group),
          let container = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: Self.appGroup) else {
      Self.recordOutcome(ids: true, decrypted: false, reason: "NSE session/store unavailable")
      finish(body: "New message")
      return
    }

    let storePath = container.appendingPathComponent("matrix-native").path
    // Open the SAME encrypted store the app created: push the shared store key into the
    // Rust core before decrypting. Missing key ⇒ can't open the encrypted store.
    guard let storeKey = Self.storeKeyBase64(group: group) else {
      Self.recordOutcome(ids: true, decrypted: false, reason: "no store key in NSE")
      finish(body: "New message")
      return
    }
    setStoreKey(key: storeKey)
    do {
      let json = try decryptEvent(
        baseUrl: session.baseUrl, userId: session.userId, deviceId: session.deviceId,
        accessToken: session.accessToken, storePath: storePath,
        roomId: roomId, eventId: eventId
      )
      guard let data = json.data(using: .utf8),
            let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
        Self.recordOutcome(ids: true, decrypted: false, reason: "decrypt result unparseable")
        finish(body: "New message")
        return
      }
      if (obj["decrypted"] as? Bool) == true, let body = obj["body"] as? String {
        Self.recordOutcome(ids: true, decrypted: true)
        let name = (obj["senderName"] as? String).flatMap { $0.isEmpty ? nil : $0 }
          ?? (obj["sender"] as? String) ?? "Bread Chat"
        let mentioned = (obj["mentioned"] as? Bool) == true
        let isDm = (obj["isDm"] as? Bool) == true
        let roomName = (obj["roomName"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        // Avatar image (sender's for a DM, room's for a group) the Rust core resolved into
        // the shared container; drives the communication-notification icon.
        let avatarPath = (obj["avatarPath"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        let senderId = (obj["sender"] as? String) ?? ""
        let isMeteor = (obj["isMeteor"] as? Bool) == true
        let isEvent = (obj["isEvent"] as? Bool) == true
        let eventName = (obj["eventName"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? body
        let isBoard = (obj["isBoard"] as? Bool) == true
        let boardTitle = (obj["boardTitle"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "a board"
        let isBoardPost = (obj["isBoardPost"] as? Bool) == true
        let boardPostTitle = (obj["boardPostTitle"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "a board"
        if isEvent {
          // "<name> invited you to <event>" — group titled by chat name, DM by the sender.
          let inviteBody = "\(name) invited you to \(eventName)"
          if !isDm, let roomName {
            finish(
              title: roomName, body: inviteBody,
              avatarPath: avatarPath, senderId: senderId, senderName: name,
              isDm: false, roomName: roomName, roomId: roomId
            )
          } else {
            finish(
              title: name, body: inviteBody,
              avatarPath: avatarPath, senderId: senderId, senderName: name,
              isDm: true, roomName: nil, roomId: roomId
            )
          }
        } else if isBoard {
          // "<name> posted a board: <title>" — group titled by chat name, DM by the sender.
          let boardBody = "\(name) posted a board: \(boardTitle)"
          if !isDm, let roomName {
            finish(
              title: roomName, body: boardBody,
              avatarPath: avatarPath, senderId: senderId, senderName: name,
              isDm: false, roomName: roomName, roomId: roomId
            )
          } else {
            finish(
              title: name, body: boardBody,
              avatarPath: avatarPath, senderId: senderId, senderName: name,
              isDm: true, roomName: nil, roomId: roomId
            )
          }
        } else if isBoardPost {
          // "<name> posted on <board>" — group titled by chat name, DM by the sender.
          let postBody = "\(name) posted on \(boardPostTitle)"
          if !isDm, let roomName {
            finish(
              title: roomName, body: postBody,
              avatarPath: avatarPath, senderId: senderId, senderName: name,
              isDm: false, roomName: roomName, roomId: roomId
            )
          } else {
            finish(
              title: name, body: postBody,
              avatarPath: avatarPath, senderId: senderId, senderName: name,
              isDm: true, roomName: nil, roomId: roomId
            )
          }
        } else if isMeteor {
          // "<name> sent a Meteor" — a group is titled by the chat name, a DM by the sender.
          // `body` is already "sent a Meteor" from the core.
          if !isDm, let roomName {
            finish(
              title: roomName, body: "\(name) \(body)",
              avatarPath: avatarPath, senderId: senderId, senderName: name,
              isDm: false, roomName: roomName, roomId: roomId
            )
          } else {
            finish(
              title: name, body: body,
              avatarPath: avatarPath, senderId: senderId, senderName: name,
              isDm: true, roomName: nil, roomId: roomId
            )
          }
        } else if mentioned {
          // A mention keeps its distinct "X mentioned you" title + mention sound.
          finish(
            title: "\(name) mentioned you", body: body, mentioned: true,
            avatarPath: avatarPath, senderId: senderId, senderName: name,
            isDm: isDm, roomName: roomName, roomId: roomId
          )
        } else if !isDm, let roomName {
          // Group: the chat name is the title, the body is prefixed with the sender.
          finish(
            title: roomName, body: "\(name): \(body)",
            avatarPath: avatarPath, senderId: senderId, senderName: name,
            isDm: false, roomName: roomName, roomId: roomId
          )
        } else {
          // DM (or a group with no resolvable name): sender as title, message as body.
          finish(
            title: name, body: body,
            avatarPath: avatarPath, senderId: senderId, senderName: name,
            isDm: true, roomName: nil, roomId: roomId
          )
        }
      } else {
        // Content-free reason from the core (e.g. "room key missing") so the Diagnostics
        // report can tell a decrypt failure apart from a formatting bug on the next repro.
        let reason = (obj["reason"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "not decryptable"
        Self.recordOutcome(ids: true, decrypted: false, reason: reason)
        finish(body: "New message")
      }
    } catch {
      // Keep the reason content-free (the error text can name the room/event).
      Self.recordOutcome(ids: true, decrypted: false, reason: "decrypt threw")
      finish(body: "New message")
    }
  }

  // iOS is about to cut us off — mark it so a slow decrypt is distinguishable.
  override func serviceExtensionTimeWillExpire() {
    Self.recordOutcome(ids: true, decrypted: false, reason: "NSE timed out")
    if let contentHandler, let bestAttempt {
      bestAttempt.body = "New message"
      contentHandler(bestAttempt)
    }
  }

  // Append a metadata-only outcome (booleans + a content-free reason + timestamp) to a small
  // ring in App-Group UserDefaults, so the app's Diagnostics report can show WHY a killed-app
  // iOS push came through as the generic "New message" — the NSE runs in its own process, so
  // it can't reach the app's private SecureStore trail (pushBackgroundTask.ts, Android only).
  static let outcomesKey = "breadchat.push.outcomes.nse.v1"
  static let outcomesLimit = 5
  static func recordOutcome(ids: Bool, decrypted: Bool, reason: String? = nil) {
    guard let defaults = UserDefaults(suiteName: appGroup) else { return }
    var arr = (defaults.array(forKey: outcomesKey) as? [[String: Any]]) ?? []
    var entry: [String: Any] = [
      "at": Int(Date().timeIntervalSince1970 * 1000), "ids": ids, "decrypted": decrypted,
    ]
    if let reason, !reason.isEmpty { entry["reason"] = reason }
    arr.append(entry)
    if arr.count > outcomesLimit { arr = Array(arr.suffix(outcomesLimit)) }
    defaults.set(arr, forKey: outcomesKey)
  }

  private struct Session {
    let baseUrl: String, userId: String, deviceId: String, accessToken: String
  }

  // Resolve the shared keychain access group (<team-prefix>.group.chat.bread.app) at
  // runtime, so we read from the SAME explicit group the app wrote to. The app reads with
  // an explicit group; a group-less read is unreliable inside an app extension, so we
  // mirror the explicit-group approach here rather than relying on an implicit search.
  private static func sharedAccessGroup() -> String? {
    let probe: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccount as String: "bread.nse.kc.probe",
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
          let group = attrs[kSecAttrAccessGroup as String] as? String,
          let prefix = group.components(separatedBy: ".").first else {
      return nil
    }
    return "\(prefix).\(appGroup)"
  }

  // Read a shared-Keychain item by account from the explicit shared access group.
  private static func keychainRead(account: String, group: String) -> Data? {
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

  // The SQLite store passphrase (base64), written once by the app into the shared Keychain.
  private static func storeKeyBase64(group: String) -> String? {
    keychainRead(account: "store-key-v1", group: group)?.base64EncodedString()
  }

  // The session the app persisted for us — from the shared Keychain now, not UserDefaults.
  private static func loadSession(group: String) -> Session? {
    guard let data = keychainRead(account: "nse-session-v1", group: group),
          let s = try? JSONSerialization.jsonObject(with: data) as? [String: String],
          let baseUrl = s["baseUrl"], let userId = s["userId"],
          let deviceId = s["deviceId"], let accessToken = s["accessToken"] else {
      return nil
    }
    return Session(baseUrl: baseUrl, userId: userId, deviceId: deviceId, accessToken: accessToken)
  }
}
