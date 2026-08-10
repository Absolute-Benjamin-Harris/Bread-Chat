import ExpoModulesCore
import NativeMatrixCore
import Security

// Forwards native -> RN events from the Rust sync loop to the Expo `onEvent` channel.
final class ExpoEventSink: EventSink, @unchecked Sendable {
  private let forward: (String, String) -> Void
  init(_ forward: @escaping (String, String) -> Void) { self.forward = forward }
  func emit(name: String, dataJson: String) { forward(name, dataJson) }
}

// Phase 0 shell for the native matrix-rust-sdk bridge. See src/crypto/NATIVE_CRYPTO_PLAN.md.
//
// Surface (transport-agnostic, mirrors the retired WebView JSON-RPC protocol):
//   - AsyncFunction "call"(method, paramsJson) -> resultJson   (the ~90 RPC handlers)
//   - Event "onEvent" { name, dataJson }                       (sync/timeline/crypto pushes)
//
// Only `ping` is wired today; the real handlers land once the matrix-rust-sdk
// UniFFI bindings are integrated (Phase 1).
public class NativeMatrixModule: Module {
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
    }

    // Delegate to a plain method: a switch this large inside the result-builder
    // closure overwhelms the Swift type-checker ("failed to produce diagnostic").
    AsyncFunction("call") { (method: String, paramsJson: String, promise: Promise) in
      self.handleCall(method: method, paramsJson: paramsJson, promise: promise)
    }
  }

  // The shared App-Group crypto/state store path (same as the appGroupStorePath RPC),
  // injected into the auth handlers so RN's auth flow doesn't have to thread it.
  private func nativeStorePath() -> String? {
    FileManager.default
      .containerURL(forSecurityApplicationGroupIdentifier: "group.chat.bread.app")?
      .appendingPathComponent("matrix-native").path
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
