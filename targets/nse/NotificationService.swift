import UserNotifications
import Foundation
import Security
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

    func finish(title: String? = nil, body: String, mentioned: Bool = false) {
      if let title { bestAttempt.title = title }
      bestAttempt.body = body
      // An @-mention (direct, via a sub-group, or @Everyone) gets the distinct mention
      // sound even on the lock screen — matching the app-foreground notification. The
      // sound file is bundled in the main app (see app.json / pbxproj: mention.wav).
      if mentioned {
        bestAttempt.sound = UNNotificationSound(named: UNNotificationSoundName("mention.wav"))
      }
      contentHandler(bestAttempt)
    }

    let info = request.content.userInfo
    guard let roomId = info["room_id"] as? String,
          let eventId = info["event_id"] as? String else {
      finish(body: "New message")
      return
    }
    // Resolve the shared Keychain group, restore the session, and read the store key the
    // app wrote there. Any miss falls back to the generic push text (never leaks state).
    guard let group = Self.sharedAccessGroup(),
          let session = Self.loadSession(group: group),
          let container = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: Self.appGroup) else {
      finish(body: "New message")
      return
    }

    let storePath = container.appendingPathComponent("matrix-native").path
    // Open the SAME encrypted store the app created: push the shared store key into the
    // Rust core before decrypting. Missing key ⇒ can't open the encrypted store.
    guard let storeKey = Self.storeKeyBase64(group: group) else {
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
        finish(body: "New message")
        return
      }
      if (obj["decrypted"] as? Bool) == true, let body = obj["body"] as? String {
        let name = (obj["senderName"] as? String).flatMap { $0.isEmpty ? nil : $0 }
          ?? (obj["sender"] as? String) ?? "Bread Chat"
        let mentioned = (obj["mentioned"] as? Bool) == true
        let isDm = (obj["isDm"] as? Bool) == true
        let roomName = (obj["roomName"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        if mentioned {
          // A mention keeps its distinct "X mentioned you" title + mention sound.
          finish(title: "\(name) mentioned you", body: body, mentioned: true)
        } else if !isDm, let roomName {
          // Group: the chat name is the title, the body is prefixed with the sender.
          finish(title: roomName, body: "\(name): \(body)")
        } else {
          // DM (or a group with no resolvable name): sender as title, message as body.
          finish(title: name, body: body)
        }
      } else {
        finish(body: "New message")
      }
    } catch {
      finish(body: "New message")
    }
  }

  // iOS is about to cut us off — mark it so a slow decrypt is distinguishable.
  override func serviceExtensionTimeWillExpire() {
    if let contentHandler, let bestAttempt {
      bestAttempt.body = "New message"
      contentHandler(bestAttempt)
    }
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
