// Manual mock: expo-video-thumbnails is a native module (no Node implementation).
// Tests don't generate real posters — that's exercised on device — so return a
// stub so modules importing it (ChatScreen) can load under jest.
module.exports = {
  getThumbnailAsync: async () => ({ uri: 'file:///tmp/poster.jpg', width: 640, height: 360 }),
};
