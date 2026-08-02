#!/usr/bin/env bash
# Build the native core for Apple platforms and stage the artifacts into the
# Expo module's ios/ dir: a Swift wrapper + an XCFramework (device + simulator).
# Re-run after any change to the Rust crate. See src/crypto/NATIVE_CRYPTO_PLAN.md.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck disable=SC1090
source "$HOME/.cargo/env"
# cmake (for aws-lc-sys) lives under Homebrew.
export PATH="/opt/homebrew/bin:$PATH"
# Match the app's iOS deployment target so the Rust/C objects (sqlite, aws-lc)
# aren't built for a newer OS than the app links against (avoids ~370 ld warnings
# and App Store validation trouble). Keep in sync with NativeMatrix.podspec.
export IPHONEOS_DEPLOYMENT_TARGET=16.4

LIB=native_matrix_core
GEN=generated
HDR=include
OUT=../ios

echo "==> 1/5 host build (for bindgen metadata)"
cargo build --release

echo "==> 2/5 generate Swift bindings"
rm -rf "$GEN" && mkdir -p "$GEN"
cargo run --release --bin uniffi-bindgen -- generate \
  --library "target/release/lib${LIB}.dylib" \
  --language swift --out-dir "$GEN"

echo "==> 3/5 iOS device + simulator static libs"
cargo build --release --target aarch64-apple-ios
cargo build --release --target aarch64-apple-ios-sim

echo "==> 4/5 assemble headers + XCFramework"
rm -rf "$HDR" && mkdir -p "$HDR"
cp "$GEN/${LIB}FFI.h" "$HDR/"
cp "$GEN/${LIB}FFI.modulemap" "$HDR/module.modulemap"
rm -rf "$OUT/NativeMatrixCore.xcframework"
xcodebuild -create-xcframework \
  -library "target/aarch64-apple-ios/release/lib${LIB}.a"     -headers "$HDR" \
  -library "target/aarch64-apple-ios-sim/release/lib${LIB}.a" -headers "$HDR" \
  -output "$OUT/NativeMatrixCore.xcframework"

echo "==> 5/5 stage Swift wrapper"
cp "$GEN/${LIB}.swift" "$OUT/NativeMatrixCore.swift"

echo "==> done: $OUT/NativeMatrixCore.xcframework + $OUT/NativeMatrixCore.swift"
