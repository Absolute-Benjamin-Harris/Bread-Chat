Pod::Spec.new do |s|
  s.name           = 'NativeMatrix'
  s.version        = '1.0.0'
  s.summary        = 'Native Matrix (matrix-rust-sdk) bridge for Bread Chat'
  s.description    = 'RN <-> native crypto/sync bridge. See src/crypto/NATIVE_CRYPTO_PLAN.md'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # For the killed-app notification-action handler: NativeMatrixModule registers itself as an
  # expo-notifications NotificationDelegate (NotificationCenterManager) to service Reply/Mute.
  s.dependency 'ExpoNotifications'
  # The Rust core lives in its own pod (single owner of the XCFramework, shared with
  # the NSE). NativeMatrixModule.swift does `import NativeMatrixCore`. Declaring the
  # NativeMatrixCore pod for the app target is done via plugins/withNativeMatrixCorePod.js.
  s.dependency 'NativeMatrixCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  # Only the Expo module glue — the generated UniFFI Swift (NativeMatrixCore.swift)
  # belongs to the NativeMatrixCore pod, not here.
  s.source_files = "NativeMatrixModule.swift"
end
