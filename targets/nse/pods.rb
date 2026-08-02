# Linked into the `nse` target's Podfile block by @bacons/apple-targets.
# Gives the Notification Service Extension the Rust matrix-sdk core so it can
# decrypt one event. Path is relative to ios/Podfile.
pod 'NativeMatrixCore', :path => '../modules/native-matrix/ios'
