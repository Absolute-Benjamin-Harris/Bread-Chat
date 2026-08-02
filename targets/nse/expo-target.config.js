/** @type {import('@bacons/apple-targets/app.plugin').Config} */
// Notification Service Extension. Wakes on an event_id_only push, opens the shared
// App-Group crypto store, and decrypts the one event for a real preview.
// App Groups auto-mirror from app.json ios.entitlements (group.chat.bread.app).
// See src/crypto/NATIVE_CRYPTO_PLAN.md.
module.exports = {
  type: 'notification-service',
  name: 'nse',
  displayName: 'Bread Chat Notifications',
  // The NSE must join the App Group to open the same crypto store as the app, and share
  // the Keychain access group so it can read the store-encryption key + session the app
  // wrote there (replacing the old plaintext UserDefaults copy).
  entitlements: {
    'com.apple.security.application-groups': ['group.chat.bread.app'],
    'keychain-access-groups': ['$(AppIdentifierPrefix)group.chat.bread.app'],
  },
};
