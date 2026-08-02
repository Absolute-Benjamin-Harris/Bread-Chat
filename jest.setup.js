// Reanimated + zoom-toolkit are native, UI-thread modules used only by the image
// viewer. They aren't unit-tested (gesture behaviour is validated on device), and
// importing them pulls in react-native-worklets, whose native module can't
// initialise under Jest/Node. Mock them so modules that import the viewer load.
// Minimal stub — the viewer only uses runOnJS; the real mock pulls in worklets.
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { createAnimatedComponent: (c) => c },
  runOnJS: (fn) => fn,
  useSharedValue: (v) => ({ value: v }),
  useAnimatedProps: () => ({}),
}));

jest.mock('react-native-zoom-toolkit', () => ({
  Gallery: () => null,
  fitContainer: (aspectRatio, container) => container,
}));

// expo-image is a native module; its real entry pulls in expo-asset/expo-font,
// which aren't resolvable under Jest. Stub it to a plain RN View so components that
// render images (the camera preview, viewers, trays) can be unit-tested.
jest.mock('expo-image', () => {
  const { View } = require('react-native');
  return { __esModule: true, Image: View };
});

// @expo/vector-icons loads the icon fonts (expo-font/expo-asset) at import time,
// which don't resolve under Jest. Stub the sets our Icon primitive uses to plain
// string host components, so any Icon-rendering component is unit-testable.
jest.mock('@expo/vector-icons', () => ({
  Feather: 'Feather',
  MaterialCommunityIcons: 'MaterialCommunityIcons',
}));

// @react-native-masked-view/masked-view is a native view; stub it to a plain RN View
// (its default export) so components that render gradient-masked icons stay testable.
jest.mock('@react-native-masked-view/masked-view', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: View };
});

// expo-linear-gradient renders a native gradient view; stub it to a plain RN View so
// components that draw gradients (the new-chat FAB, chat backgrounds, theme swatches)
// stay unit-testable in Node. The gradient's appearance is validated on device.
jest.mock('expo-linear-gradient', () => {
  const { View } = require('react-native');
  return { __esModule: true, LinearGradient: View };
});

// react-native-keyboard-controller is native (keyboard inset listeners); its real
// binding can't initialise under Jest. Use the library's shipped jest mock so any
// component that renders its KeyboardAvoidingView / KeyboardProvider stays testable.
jest.mock('react-native-keyboard-controller', () =>
  require('react-native-keyboard-controller/jest'),
);

// expo-audio is a native module (recording + playback); its real entry can't
// initialise under Jest. Stub the hooks/APIs the voice-message recorder + bubble use
// so any component that imports them (via ChatScreen) is unit-testable. Recording and
// playback behaviour is validated on device, not here.
jest.mock('expo-audio', () => ({
  __esModule: true,
  useAudioRecorder: () => ({
    prepareToRecordAsync: jest.fn().mockResolvedValue(undefined),
    record: jest.fn(),
    stop: jest.fn().mockResolvedValue(undefined),
    uri: null,
  }),
  useAudioRecorderState: () => ({ isRecording: false, durationMillis: 0 }),
  useAudioPlayer: () => ({ play: jest.fn(), pause: jest.fn(), seekTo: jest.fn() }),
  useAudioPlayerStatus: () => ({ playing: false, currentTime: 0, duration: 0 }),
  RecordingPresets: { HIGH_QUALITY: {} },
  AudioModule: { requestRecordingPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }) },
  setAudioModeAsync: jest.fn().mockResolvedValue(undefined),
}));
