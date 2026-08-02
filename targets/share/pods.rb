# Linked into the `share` target's Podfile block by @bacons/apple-targets.
# Gives the Share Extension the Rust matrix-sdk core so it can restore the session and
# send the shared content to the chosen chats (like the NSE links it to decrypt). Path is
# relative to ios/Podfile.
pod 'NativeMatrixCore', :path => '../modules/native-matrix/ios'
