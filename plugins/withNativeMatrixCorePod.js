const { withPodfile } = require('expo/config-plugins');

// Declares the local NativeMatrixCore pod for the MAIN app target so its Rust core
// (the single owner of NativeMatrixCore.xcframework) is linked and its `NativeMatrixCore`
// Swift module is importable from NativeMatrixModule.swift. The NSE gets the same pod via
// targets/nse/pods.rb. Keeping one owner avoids "redefinition of module native_matrix_coreFFI".
// See src/crypto/NATIVE_CRYPTO_PLAN.md.
const LINE = "  pod 'NativeMatrixCore', :path => '../modules/native-matrix/ios'";

module.exports = function withNativeMatrixCorePod(config) {
  return withPodfile(config, (config) => {
    const contents = config.modResults.contents;
    if (contents.includes("pod 'NativeMatrixCore'")) return config;
    // Insert right after `use_expo_modules!` inside the main target block.
    config.modResults.contents = contents.replace(
      /(\n\s*use_expo_modules!)/,
      `$1\n${LINE}`,
    );
    return config;
  });
};
