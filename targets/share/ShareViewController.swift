import UIKit
import Security
import UniformTypeIdentifiers
import LinkPresentation
import NativeMatrixCore

// Share Extension with its OWN chat-picker UI (WhatsApp / Messenger style), themed to
// match Bread Chat: the user sees the shared item as a preview, types an optional message,
// picks chats, and it sends E2EE straight from the extension (the host app never opens).
// Restores the same session + App-Group crypto store the app maintains (mirroring the NSE)
// and reuses the Rust core's get_rooms / send_message / send_media via ext_restore.
class ShareViewController: UIViewController {
  private static let appGroup = "group.chat.bread.app"

  // Bread Chat theme (mirrors src/theme/colors.ts).
  private enum Theme {
    static let bg = UIColor.black                              // app background (OLED)
    static let elevated = UIColor(hex: 0x20252D)              // cards / inputs
    static let secondary = UIColor(hex: 0x181C22)
    static let divider = UIColor(hex: 0x2A3038)
    static let accent = UIColor(hex: 0x2563EB)                // brand accent
    static let textPrimary = UIColor(hex: 0xF6F5F3)
    static let textSecondary = UIColor(hex: 0xB6BDC8)
    static let textTertiary = UIColor(hex: 0x808895)
    static let pastels = [0xF7C8D0, 0xF6C9A8, 0xF7E2A0, 0xBFE6C4, 0xB7DEEC, 0xCFC6EF, 0xD3E4A8, 0xEFC7D9]
  }

  // Captured shared content.
  private var sharedURL: String?           // a shared web link — shown as a rich LPLinkView
  private var sharedText: String = ""      // shared plain text (non-URL) — shown as a card
  private var imageData: [Data] = []
  private struct SharedFile { let data: Data; let name: String; let mime: String }
  private var sharedFiles: [SharedFile] = []
  // Skip a file larger than this — the share extension has a tight memory budget and the bytes
  // cross to the core as base64 (~1.33×).
  private static let maxFileBytes = 50 * 1024 * 1024

  // The full body of the shared item to send (link and/or text), untouched by the user.
  private var sharedItemBody: String {
    [sharedURL, sharedText.isEmpty ? nil : sharedText].compactMap { $0 }.joined(separator: "\n")
  }

  // Chats + selection.
  private struct Chat { let roomId: String; let title: String; let avatarMxc: String?; let key: String }
  private var chats: [Chat] = []
  private var selected = Set<String>()
  private var restored = false
  private var avatarCache: [String: UIImage] = [:]
  private var avatarLoading = Set<String>()

  // UI
  private let messageField = UITextField()
  private let tableView = UITableView(frame: .zero, style: .plain)
  private let sendButton = UIBarButtonItem()
  private let spinner = UIActivityIndicatorView(style: .large)
  private var navBar: UINavigationBar!
  private var previewContainer: UIStackView!

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = Theme.bg
    overrideUserInterfaceStyle = .dark
    buildUI()
    // Load the chat list immediately — it must NOT wait on (or be blocked by) shared-content
    // parsing, or a slow/odd attachment would leave the picker empty.
    restoreAndLoadRooms()
    loadSharedItems { [weak self] in
      self?.renderPreview()
      self?.updateSendEnabled()
    }
  }

  // MARK: - UI

  private func buildUI() {
    navBar = UINavigationBar()
    navBar.translatesAutoresizingMaskIntoConstraints = false
    navBar.isTranslucent = false
    navBar.barTintColor = Theme.bg
    navBar.backgroundColor = Theme.bg
    navBar.titleTextAttributes = [.foregroundColor: Theme.textPrimary]
    navBar.tintColor = Theme.accent
    let navItem = UINavigationItem(title: "Share to Bread Chat")
    navItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancel))
    sendButton.title = "Send"
    sendButton.style = .done
    sendButton.target = self
    sendButton.action = #selector(sendTapped)
    sendButton.isEnabled = false
    navItem.rightBarButtonItem = sendButton
    navBar.setItems([navItem], animated: false)
    view.addSubview(navBar)

    // Shared-item preview (non-editable) — a rounded card holding image thumbs and/or the link.
    previewContainer = UIStackView()
    previewContainer.translatesAutoresizingMaskIntoConstraints = false
    previewContainer.axis = .vertical
    previewContainer.spacing = 8
    previewContainer.backgroundColor = Theme.secondary
    previewContainer.layer.cornerRadius = 14
    previewContainer.isLayoutMarginsRelativeArrangement = true
    previewContainer.layoutMargins = UIEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
    view.addSubview(previewContainer)

    // "Type a message" field.
    messageField.translatesAutoresizingMaskIntoConstraints = false
    messageField.placeholder = "Type a message"
    messageField.attributedPlaceholder = NSAttributedString(
      string: "Type a message", attributes: [.foregroundColor: Theme.textTertiary])
    messageField.textColor = Theme.textPrimary
    messageField.font = .systemFont(ofSize: 16)
    messageField.backgroundColor = Theme.elevated
    messageField.layer.cornerRadius = 12
    messageField.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 1))
    messageField.leftViewMode = .always
    messageField.rightView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 1))
    messageField.rightViewMode = .always
    messageField.addTarget(self, action: #selector(updateSendEnabled), for: .editingChanged)
    view.addSubview(messageField)

    let listLabel = UILabel()
    listLabel.translatesAutoresizingMaskIntoConstraints = false
    listLabel.text = "Send to"
    listLabel.font = .systemFont(ofSize: 13, weight: .semibold)
    listLabel.textColor = Theme.textSecondary
    view.addSubview(listLabel)
    self.listLabel = listLabel

    tableView.translatesAutoresizingMaskIntoConstraints = false
    tableView.backgroundColor = Theme.bg
    tableView.separatorColor = Theme.divider
    tableView.separatorInset = UIEdgeInsets(top: 0, left: 72, bottom: 0, right: 0)
    tableView.dataSource = self
    tableView.delegate = self
    tableView.register(ChatCell.self, forCellReuseIdentifier: "chat")
    tableView.rowHeight = 60
    view.addSubview(tableView)

    spinner.translatesAutoresizingMaskIntoConstraints = false
    spinner.color = Theme.accent
    spinner.hidesWhenStopped = true
    view.addSubview(spinner)
    spinner.startAnimating()

    NSLayoutConstraint.activate([
      navBar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      navBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      navBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),

      previewContainer.topAnchor.constraint(equalTo: navBar.bottomAnchor, constant: 12),
      previewContainer.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
      previewContainer.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),

      messageField.topAnchor.constraint(equalTo: previewContainer.bottomAnchor, constant: 12),
      messageField.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
      messageField.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
      messageField.heightAnchor.constraint(equalToConstant: 46),

      listLabel.topAnchor.constraint(equalTo: messageField.bottomAnchor, constant: 16),
      listLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),

      tableView.topAnchor.constraint(equalTo: listLabel.bottomAnchor, constant: 6),
      tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor),

      spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      spinner.centerYAnchor.constraint(equalTo: tableView.centerYAnchor),
    ])
  }

  private var listLabel: UILabel!

  // Fill the preview card with image thumbnails, a rich link card, and/or plain text.
  private func renderPreview() {
    for v in previewContainer.arrangedSubviews { v.removeFromSuperview() }
    if !imageData.isEmpty {
      let row = UIStackView()
      row.axis = .horizontal
      row.spacing = 8
      for d in imageData.prefix(6) {
        let iv = UIImageView(image: UIImage(data: d))
        iv.contentMode = .scaleAspectFill
        iv.clipsToBounds = true
        iv.layer.cornerRadius = 8
        iv.translatesAutoresizingMaskIntoConstraints = false
        iv.widthAnchor.constraint(equalToConstant: 64).isActive = true
        iv.heightAnchor.constraint(equalToConstant: 64).isActive = true
        row.addArrangedSubview(iv)
      }
      row.addArrangedSubview(UIView())
      previewContainer.addArrangedSubview(row)
    }
    // A shared document → a compact card row (doc icon + filename), one per file.
    for f in sharedFiles {
      let fileRow = UIStackView()
      fileRow.axis = .horizontal
      fileRow.spacing = 10
      fileRow.alignment = .center
      let iconView = UIImageView(image: UIImage(systemName: "doc.fill"))
      iconView.tintColor = Theme.textSecondary
      iconView.contentMode = .scaleAspectFit
      iconView.translatesAutoresizingMaskIntoConstraints = false
      iconView.widthAnchor.constraint(equalToConstant: 22).isActive = true
      iconView.heightAnchor.constraint(equalToConstant: 22).isActive = true
      let name = UILabel()
      name.text = f.name
      name.numberOfLines = 1
      name.lineBreakMode = .byTruncatingMiddle
      name.font = .systemFont(ofSize: 15)
      name.textColor = Theme.textPrimary
      fileRow.addArrangedSubview(iconView)
      fileRow.addArrangedSubview(name)
      previewContainer.addArrangedSubview(fileRow)
    }
    // A link may arrive as a URL attachment OR as plain text (e.g. YouTube) — render the
    // rich card for whichever, and show only any remaining non-URL text as a label.
    let (link, extra) = linkAndExtra()
    if let link {
      renderLinkPreview(link)
    }
    if !extra.isEmpty {
      let label = UILabel()
      label.text = extra
      label.numberOfLines = 3
      label.font = .systemFont(ofSize: 14)
      label.textColor = (imageData.isEmpty && link == nil) ? Theme.textPrimary : Theme.textSecondary
      previewContainer.addArrangedSubview(label)
    }
    previewContainer.isHidden = imageData.isEmpty && sharedFiles.isEmpty && link == nil && extra.isEmpty
  }

  // Resolve the link to preview and any leftover text: prefer a URL attachment, else find a
  // URL inside the shared plain text (stripping it from the leftover text so it isn't shown
  // twice). The full shared item is still SENT untouched via sharedItemBody.
  private func linkAndExtra() -> (URL?, String) {
    if let s = sharedURL, let u = URL(string: s) { return (u, sharedText) }
    if let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) {
      let ns = sharedText as NSString
      if let m = detector.firstMatch(in: sharedText, options: [], range: NSRange(location: 0, length: ns.length)),
         let url = m.url {
        let extra = ns.replacingCharacters(in: m.range, with: "").trimmingCharacters(in: .whitespacesAndNewlines)
        return (url, extra)
      }
    }
    return (nil, sharedText)
  }

  // Longest a link card may get — a tall portrait thumbnail would otherwise fill the whole
  // sheet and hide the chat list. LPLinkView reflows to a compact layout when height-capped.
  private static let linkCardMaxHeight: CGFloat = 200

  // Constrain an LPLinkView so a portrait thumbnail can't push the rest of the UI offscreen.
  private func capLinkView(_ view: LPLinkView) {
    view.translatesAutoresizingMaskIntoConstraints = false
    view.clipsToBounds = true
    view.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
    view.heightAnchor.constraint(lessThanOrEqualToConstant: Self.linkCardMaxHeight).isActive = true
  }

  // A native rich link card (LPLinkView). Fetching Open Graph metadata + the thumbnail is a
  // network round-trip we can't avoid, so we show an INSTANT loading placeholder (domain +
  // spinner) for immediate feedback, kick the fetch off right away (before the heavier
  // session restore competes for the network), then swap in the populated card. If the
  // fetch already finished (cached), show the card straight away.
  private var linkMetadata: LPLinkMetadata?

  private func renderLinkPreview(_ url: URL) {
    if let metadata = linkMetadata {
      let card = LPLinkView(metadata: metadata)
      capLinkView(card)
      previewContainer.addArrangedSubview(card)
      return
    }
    let loading = makeLinkLoadingView(url)
    previewContainer.addArrangedSubview(loading)
    beginLinkFetch(url) { [weak self] metadata in
      guard let self else { return }
      guard let idx = self.previewContainer.arrangedSubviews.firstIndex(of: loading) else { return }
      loading.removeFromSuperview()
      let card = LPLinkView(metadata: metadata)
      self.capLinkView(card)
      self.previewContainer.insertArrangedSubview(card, at: idx)
    }
  }

  // Fetch metadata once (cached in linkMetadata), on the main queue. Started as early as
  // possible so it races ahead of the session restore rather than behind it.
  private func beginLinkFetch(_ url: URL, then show: @escaping (LPLinkMetadata) -> Void) {
    let provider = LPMetadataProvider()
    provider.timeout = 10
    provider.startFetchingMetadata(for: url) { [weak self] metadata, _ in
      guard let metadata else { return }
      DispatchQueue.main.async {
        self?.linkMetadata = metadata
        show(metadata)
      }
    }
  }

  // Instant placeholder while the rich card loads: a rounded row with a spinner + domain.
  private func makeLinkLoadingView(_ url: URL) -> UIView {
    let row = UIStackView()
    row.axis = .horizontal
    row.spacing = 10
    row.alignment = .center
    row.isLayoutMarginsRelativeArrangement = true
    row.layoutMargins = UIEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
    row.backgroundColor = Theme.elevated
    row.layer.cornerRadius = 10
    let spin = UIActivityIndicatorView(style: .medium)
    spin.color = Theme.textSecondary
    spin.startAnimating()
    let label = UILabel()
    label.text = url.host ?? url.absoluteString
    label.font = .systemFont(ofSize: 14, weight: .medium)
    label.textColor = Theme.textSecondary
    row.addArrangedSubview(spin)
    row.addArrangedSubview(label)
    row.addArrangedSubview(UIView())
    return row
  }

  @objc private func updateSendEnabled() {
    let hasMsg = !(messageField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    let hasItem = sharedURL != nil || !sharedText.isEmpty || !imageData.isEmpty || !sharedFiles.isEmpty
    sendButton.isEnabled = restored && !selected.isEmpty && (hasItem || hasMsg)
  }

  // MARK: - Capture shared content

  private func loadSharedItems(_ done: @escaping () -> Void) {
    var text: String?
    var url: String?
    let group = DispatchGroup()
    let lock = NSLock()
    for item in (extensionContext?.inputItems as? [NSExtensionItem]) ?? [] {
      for provider in item.attachments ?? [] {
        // The best concrete type to pull real file bytes from: a registered type that is honest
        // file data — NOT a url/file-url wrapper (a document shared from Files conforms to
        // public.url) and NOT plain text (which we'd rather send as a message). nil for a pure
        // web-link / text share. This lets an arbitrary document be caught before the web-URL
        // branch, so it becomes an m.file instead of a text file:// link.
        let fileTypeId = provider.registeredTypeIdentifiers.first {
          guard let t = UTType($0) else { return false }
          return t.conforms(to: .data) && !t.conforms(to: .url)
            && !t.conforms(to: .text) && !t.conforms(to: .image)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
          group.enter()
          provider.loadItem(forTypeIdentifier: UTType.image.identifier, options: nil) { data, _ in
            defer { group.leave() }
            if let d = Self.imageBytes(data) { lock.lock(); self.imageData.append(d); lock.unlock() }
          }
        } else if let fileTypeId {
          // Arbitrary document (pdf, zip, docx, …). loadFileRepresentation writes a copy into our
          // sandbox (original filename preserved) so we can read it without a security scope.
          group.enter()
          provider.loadFileRepresentation(forTypeIdentifier: fileTypeId) { tmpUrl, _ in
            defer { group.leave() }
            guard let tmpUrl, let d = try? Data(contentsOf: tmpUrl),
                  d.count <= Self.maxFileBytes else { return }
            let mime = UTType(fileTypeId)?.preferredMIMEType
              ?? UTType(filenameExtension: tmpUrl.pathExtension)?.preferredMIMEType
              ?? "application/octet-stream"
            lock.lock()
            self.sharedFiles.append(SharedFile(data: d, name: tmpUrl.lastPathComponent, mime: mime))
            lock.unlock()
          }
        } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
          group.enter()
          provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { data, _ in
            defer { group.leave() }
            if let u = data as? URL { lock.lock(); if url == nil { url = u.absoluteString }; lock.unlock() }
          }
        } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
          group.enter()
          provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { data, _ in
            defer { group.leave() }
            if let s = data as? String { lock.lock(); if text == nil { text = s }; lock.unlock() }
          }
        }
      }
    }
    group.notify(queue: .main) {
      self.sharedURL = url
      self.sharedText = text ?? ""
      done()
    }
  }

  private static func imageBytes(_ item: NSSecureCoding?) -> Data? {
    if let url = item as? URL, let d = try? Data(contentsOf: url) { return d }
    if let img = item as? UIImage { return img.jpegData(compressionQuality: 0.9) }
    if let d = item as? Data { return d }
    return nil
  }

  // MARK: - Session + rooms

  private func restoreAndLoadRooms() {
    DispatchQueue.global(qos: .userInitiated).async {
      guard let group = Self.sharedAccessGroup(),
            let session = Self.loadSession(group: group),
            let storeKey = Self.storeKeyBase64(group: group),
            let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup) else {
        return self.showError("You need to open Bread Chat and sign in first.")
      }
      setStoreKey(key: storeKey)
      let storePath = container.appendingPathComponent("matrix-native").path
      do {
        try extRestore(baseUrl: session.baseUrl, userId: session.userId, deviceId: session.deviceId,
                       accessToken: session.accessToken, storePath: storePath)
        let json = try getRooms()
        let parsed = Self.parseRooms(json, me: session.userId)
        DispatchQueue.main.async {
          self.restored = true
          self.chats = parsed
          self.spinner.stopAnimating()
          self.tableView.reloadData()
        }
      } catch {
        self.showError("Couldn't load your chats. Please try again.")
      }
    }
  }

  private func showError(_ message: String) {
    DispatchQueue.main.async {
      self.spinner.stopAnimating()
      let alert = UIAlertController(title: "Bread Chat", message: message, preferredStyle: .alert)
      alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in self.cancel() })
      self.present(alert, animated: true)
    }
  }

  // Room title (mirrors roomTitle) + the avatar mxc to show: a DM shows the counterpart's
  // photo, a group its own; `key` seeds the pastel fallback.
  private static func parseRooms(_ json: String, me: String) -> [Chat] {
    guard let data = json.data(using: .utf8),
          let arr = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else { return [] }
    var out: [Chat] = []
    for r in arr {
      guard let roomId = r["roomId"] as? String else { continue }
      if (r["membership"] as? String) != "join" { continue }
      let name = (r["name"] as? String)?.trimmingCharacters(in: .whitespaces) ?? ""
      let isAuto = (r["nameIsAuto"] as? Bool) ?? false
      let isDirect = (r["isDirect"] as? Bool) ?? false
      let others = (r["otherMembers"] as? [String]) ?? []
      let avatars = (r["avatars"] as? [String: String]) ?? [:]
      let title: String
      if !name.isEmpty && !isAuto { title = name }
      else if !others.isEmpty { title = others.map { Self.localpart($0) }.sorted().joined(separator: ", ") }
      else if !name.isEmpty { title = name }
      else { title = roomId }
      let counterpart = (isDirect || others.count == 1) ? others.first : nil
      let avatarMxc = counterpart.flatMap { avatars[$0] } ?? (r["roomAvatar"] as? String)
      out.append(Chat(roomId: roomId, title: title, avatarMxc: avatarMxc, key: counterpart ?? roomId))
    }
    return out.sorted { $0.title.lowercased() < $1.title.lowercased() }
  }

  private static func localpart(_ mxid: String) -> String {
    let noAt = mxid.hasPrefix("@") ? String(mxid.dropFirst()) : mxid
    return String(noAt.split(separator: ":").first ?? Substring(noAt))
  }

  private func pastel(for key: String) -> UIColor {
    let sum = key.unicodeScalars.reduce(0) { $0 + Int($1.value) }
    return UIColor(hex: Theme.pastels[sum % Theme.pastels.count])
  }

  // Lazily resolve a chat's real avatar (mxc → bytes) once; refresh its row when ready.
  private func loadAvatar(for chat: Chat) {
    guard let mxc = chat.avatarMxc, avatarCache[chat.roomId] == nil, !avatarLoading.contains(chat.roomId) else { return }
    avatarLoading.insert(chat.roomId)
    DispatchQueue.global(qos: .utility).async {
      var image: UIImage?
      if let json = try? resolvePlain(mxc: mxc),
         let data = json.data(using: .utf8),
         let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
         let uri = obj["dataUri"] as? String,
         let comma = uri.range(of: ","),
         let bytes = Data(base64Encoded: String(uri[comma.upperBound...])) {
        image = UIImage(data: bytes)
      }
      DispatchQueue.main.async {
        self.avatarLoading.remove(chat.roomId)
        guard let image else { return }
        self.avatarCache[chat.roomId] = image
        if let idx = self.chats.firstIndex(where: { $0.roomId == chat.roomId }) {
          self.tableView.reloadRows(at: [IndexPath(row: idx, section: 0)], with: .none)
        }
      }
    }
  }

  // MARK: - Send

  @objc private func sendTapped() {
    guard restored, !selected.isEmpty else { return }
    let message = (messageField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let link = sharedItemBody
    let images = imageData
    let files = sharedFiles
    let rooms = Array(selected)
    sendButton.isEnabled = false
    messageField.isEnabled = false
    spinner.startAnimating()

    DispatchQueue.global(qos: .userInitiated).async {
      for roomId in rooms {
        // The shared item first (images, then a shared link/text as its own message) …
        for d in images {
          // No dimensions (0 ⇒ unknown; the receiver measures the image for aspect), no
          // thumbnail (empty thumbBase64 = "no poster"; posters are video-only, which the
          // share extension doesn't send), and not a reply.
          _ = try? sendMedia(roomId: roomId, base64Data: d.base64EncodedString(), mime: "image/jpeg", filename: "shared.jpg", width: 0, height: 0, durationMs: 0, thumbBase64: "", thumbMime: "", thumbWidth: 0, thumbHeight: 0, replyTo: nil)
        }
        // Arbitrary files → send_media infers m.file from the real mimetype.
        for f in files {
          _ = try? sendMedia(roomId: roomId, base64Data: f.data.base64EncodedString(), mime: f.mime, filename: f.name, width: 0, height: 0, durationMs: 0, thumbBase64: "", thumbMime: "", thumbWidth: 0, thumbHeight: 0, replyTo: nil)
        }
        if !link.isEmpty {
          _ = try? sendMessage(roomId: roomId, body: link, replyTo: nil, emojiSize: nil, mentionsJson: nil)
        }
        // … then the user's own accompanying message.
        if !message.isEmpty {
          _ = try? sendMessage(roomId: roomId, body: message, replyTo: nil, emojiSize: nil, mentionsJson: nil)
        }
      }
      DispatchQueue.main.async { self.complete() }
    }
  }

  @objc private func cancel() {
    extensionContext?.cancelRequest(withError: NSError(domain: "breadchat.share", code: 0))
  }

  private func complete() {
    extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
  }

  // MARK: - Shared Keychain / session (mirrors NotificationService)

  private struct Session { let baseUrl: String, userId: String, deviceId: String, accessToken: String }

  private static func sharedAccessGroup() -> String? {
    let probe: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccount as String: "bread.share.kc.probe",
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

  private static func storeKeyBase64(group: String) -> String? {
    keychainRead(account: "store-key-v1", group: group)?.base64EncodedString()
  }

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

extension ShareViewController: UITableViewDataSource, UITableViewDelegate {
  func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { chats.count }

  func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
    let cell = tableView.dequeueReusableCell(withIdentifier: "chat", for: indexPath) as! ChatCell
    let chat = chats[indexPath.row]
    let initial = String(chat.title.first ?? "?").uppercased()
    cell.configure(title: chat.title, initial: initial, pastel: pastel(for: chat.key),
                   photo: avatarCache[chat.roomId], checked: selected.contains(chat.roomId),
                   accent: Theme.accent, textColor: Theme.textPrimary)
    loadAvatar(for: chat)
    return cell
  }

  func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    let roomId = chats[indexPath.row].roomId
    if selected.contains(roomId) { selected.remove(roomId) } else { selected.insert(roomId) }
    tableView.reloadRows(at: [indexPath], with: .none)
    updateSendEnabled()
  }
}

// A chat row: circular avatar (photo or pastel + initial), title, and a coral check when
// selected. Kept a custom cell so the avatar is a real circle regardless of image.
private class ChatCell: UITableViewCell {
  private let avatar = UIImageView()
  private let initialLabel = UILabel()
  private let titleLabel = UILabel()
  private let checkView = UIImageView()

  override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
    super.init(style: style, reuseIdentifier: reuseIdentifier)
    backgroundColor = .clear
    selectionStyle = .none
    let bg = UIView(); bg.backgroundColor = UIColor(hex: 0x181C22); selectedBackgroundView = bg

    avatar.translatesAutoresizingMaskIntoConstraints = false
    avatar.contentMode = .scaleAspectFill
    avatar.clipsToBounds = true
    avatar.layer.cornerRadius = 22
    contentView.addSubview(avatar)

    initialLabel.translatesAutoresizingMaskIntoConstraints = false
    initialLabel.textAlignment = .center
    initialLabel.font = .systemFont(ofSize: 18, weight: .semibold)
    avatar.addSubview(initialLabel)

    titleLabel.translatesAutoresizingMaskIntoConstraints = false
    titleLabel.font = .systemFont(ofSize: 16, weight: .medium)
    contentView.addSubview(titleLabel)

    checkView.translatesAutoresizingMaskIntoConstraints = false
    checkView.contentMode = .scaleAspectFit
    contentView.addSubview(checkView)

    NSLayoutConstraint.activate([
      avatar.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16),
      avatar.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
      avatar.widthAnchor.constraint(equalToConstant: 44),
      avatar.heightAnchor.constraint(equalToConstant: 44),
      initialLabel.centerXAnchor.constraint(equalTo: avatar.centerXAnchor),
      initialLabel.centerYAnchor.constraint(equalTo: avatar.centerYAnchor),
      titleLabel.leadingAnchor.constraint(equalTo: avatar.trailingAnchor, constant: 12),
      titleLabel.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
      titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: checkView.leadingAnchor, constant: -12),
      checkView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -16),
      checkView.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
      checkView.widthAnchor.constraint(equalToConstant: 24),
      checkView.heightAnchor.constraint(equalToConstant: 24),
    ])
  }

  required init?(coder: NSCoder) { fatalError() }

  func configure(title: String, initial: String, pastel: UIColor, photo: UIImage?, checked: Bool, accent: UIColor, textColor: UIColor) {
    titleLabel.text = title
    titleLabel.textColor = textColor
    if let photo {
      avatar.image = photo
      avatar.backgroundColor = .clear
      initialLabel.isHidden = true
    } else {
      avatar.image = nil
      avatar.backgroundColor = pastel
      initialLabel.text = initial
      initialLabel.textColor = UIColor(hex: 0x1A1A1A)
      initialLabel.isHidden = false
    }
    let name = checked ? "checkmark.circle.fill" : "circle"
    checkView.image = UIImage(systemName: name)
    checkView.tintColor = checked ? accent : UIColor(hex: 0x3A4048)
  }
}

private extension UIColor {
  convenience init(hex: Int) {
    self.init(
      red: CGFloat((hex >> 16) & 0xFF) / 255,
      green: CGFloat((hex >> 8) & 0xFF) / 255,
      blue: CGFloat(hex & 0xFF) / 255,
      alpha: 1)
  }
}
