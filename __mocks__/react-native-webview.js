// Manual mock: react-native-webview calls TurboModuleRegistry.getEnforcing at import
// (a native module that doesn't exist under Node/jest, so it throws). Tests never
// exercise the inline embed player — that's device/integration-level — so a light
// stand-in is enough to let modules that import it (LinkPreviewCard → ChatScreen) load.
const React = require('react');

function WebView(props) {
  return React.createElement('WebView', props, props.children);
}

module.exports = { WebView, default: WebView };
