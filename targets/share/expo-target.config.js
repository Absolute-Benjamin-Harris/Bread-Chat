/** @type {import('@bacons/apple-targets/app.plugin').Config} */
// Share Extension. Lets Bread Chat appear in the system share sheet and presents its OWN
// chat-picker UI (like WhatsApp / Messenger) — you pick chats + type a message and it
// sends E2EE straight from the extension, without opening the app. It restores the same
// session + crypto store the app maintains (via the App Group + shared Keychain, exactly
// like the Notification Service Extension) and reuses the Rust core's send functions.
module.exports = {
  type: 'share',
  name: 'share',
  displayName: 'Bread Chat',
  entitlements: {
    // App Group: open the shared SQLite crypto store the app populates.
    'com.apple.security.application-groups': ['group.chat.bread.app'],
    // Shared Keychain: read the session + store-encryption key the app wrote (same items
    // the NSE reads to decrypt).
    'keychain-access-groups': ['$(AppIdentifierPrefix)group.chat.bread.app'],
  },
};
