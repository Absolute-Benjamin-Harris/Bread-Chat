module.exports = function (api) {
  api.cache(true);
  return {
    // babel-preset-expo auto-configures the react-native-worklets/reanimated
    // Babel plugin (required by react-native-reanimated) as of SDK 56.
    presets: ['babel-preset-expo'],
  };
};
