// Manual mock: react-native-compressor is a native module (no Node implementation).
// Tests don't transcode — that's device-level — so return the input uri unchanged so
// modules importing it (ChatScreen) load under jest.
module.exports = {
  Video: { compress: async (uri) => uri },
  Image: { compress: async (uri) => uri },
  Audio: { compress: async (uri) => uri },
};
