Pod::Spec.new do |s|
  s.name           = 'NativeMatrixCore'
  s.version        = '1.0.0'
  s.summary        = 'Rust matrix-sdk core (UniFFI) for the Notification Service Extension'
  s.description    = 'Standalone pod so the NSE can link the Rust core WITHOUT ExpoModulesCore/RN. ' \
                     'Vendors the same XCFramework + generated Swift as the app module. ' \
                     'See src/crypto/NATIVE_CRYPTO_PLAN.md'
  s.author         = ''
  s.homepage       = 'https://bread.chat'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  # The Rust core (built by rust/build-apple.sh) + its generated Swift wrapper.
  s.vendored_frameworks = 'NativeMatrixCore.xcframework'
  s.source_files = 'NativeMatrixCore.swift'

  # System frameworks the Rust static lib references (rustls/keychain + reachability).
  s.frameworks = 'Security', 'SystemConfiguration'

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
