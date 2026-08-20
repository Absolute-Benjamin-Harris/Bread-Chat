const { withXcodeProject } = require('expo/config-plugins');

// @bacons/apple-targets generates the NSE + share app-extension targets but only syncs their
// MARKETING_VERSION to the app — NOT their build number (CURRENT_PROJECT_VERSION), which stays
// at a stale default. App Store Connect REJECTS a build whose extension CFBundleVersion differs
// from its parent app, and `expo run:ios` warns about it on every dev build.
//
// The extension Info.plists use `CFBundleVersion = $(CURRENT_PROJECT_VERSION)`, so forcing every
// target's CURRENT_PROJECT_VERSION to the app's `ios.buildNumber` keeps parent + extensions in
// lockstep. The app target itself ignores this (its Info.plist carries a literal CFBundleVersion),
// so overwriting it is harmless. deploy-testflight.sh passes the same value as an xcodebuild
// override for release archives; this makes a prebuilt project correct on its own (incl. dev builds).
module.exports = function withExtensionBuildNumber(config) {
  return withXcodeProject(config, (config) => {
    try {
      const build = String(config.ios?.buildNumber ?? '1');
      const project = config.modResults;
      const section = project.pbxXCBuildConfigurationSection();
      for (const key of Object.keys(section)) {
        const settings = section[key]?.buildSettings;
        // Only touch configs that already declare it, so we never invent the setting on
        // unrelated aggregate targets.
        if (settings && 'CURRENT_PROJECT_VERSION' in settings) {
          settings.CURRENT_PROJECT_VERSION = build;
        }
      }
    } catch {
      // Never break prebuild over a version cosmetic — worst case the extensions keep their
      // default and deploy-testflight's xcodebuild override still fixes the release archive.
    }
    return config;
  });
};
