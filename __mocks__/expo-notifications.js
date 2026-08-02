// Manual mock: expo-notifications is a native module (no Node implementation). Its
// real import touches native APIs that don't exist under jest. Tests never exercise
// real notification delivery — that's device/integration-level — so light stand-ins
// let modules that import it (useMessageNotifications) load under jest.
module.exports = {
  setNotificationHandler: () => {},
  getPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  requestPermissionsAsync: async () => ({ granted: true }),
  setNotificationChannelAsync: async () => {},
  getDevicePushTokenAsync: async () => ({ type: 'ios', data: 'stub-token' }),
  scheduleNotificationAsync: async () => 'stub-id',
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
};
