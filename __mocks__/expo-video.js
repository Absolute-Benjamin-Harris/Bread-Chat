// Manual mock: expo-video's real module touches native SharedObjects that don't
// exist in the Node/jest environment (it throws at import). Tests never exercise
// playback — that's device/integration-level — so a light stand-in is enough to
// let modules that import the player (e.g. ChatScreen) load under jest.
const React = require('react');

function useVideoPlayer() {
  return { play: () => {}, pause: () => {}, replace: () => {}, release: () => {}, loop: false };
}

function VideoView(props) {
  return React.createElement('VideoView', props, props.children);
}

module.exports = { useVideoPlayer, VideoView };
