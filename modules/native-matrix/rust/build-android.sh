#!/usr/bin/env bash
# Build the native core for Android and stage the artifacts into the Expo module's
# android/ dir: the generated Kotlin bindings + a .so per ABI in jniLibs.
# Re-run after any change to the Rust crate. Sibling of build-apple.sh.
# See src/crypto/NATIVE_CRYPTO_PLAN.md.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck disable=SC1090
source "$HOME/.cargo/env"
export PATH="/opt/homebrew/bin:$PATH"
# The NDK cargo-ndk uses. Default to the SDK-installed one; override via env if needed.
export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$HOME/Library/Android/sdk/ndk/26.1.10909125}"

LIB=native_matrix_core
MOD=../android
# ABIs to build. arm64-v8a covers all 64-bit phones (~2015+). Add armeabi-v7a (old
# 32-bit) or x86_64 (emulator) only if needed — each ABI is a full ~2GB matrix-sdk
# cross-compile, so building several at once is disk-heavy.
ABIS=(arm64-v8a)

echo "==> 1/3 host build (for bindgen metadata)"
cargo build --release

echo "==> 2/3 generate Kotlin bindings into the module (src/main/java/uniffi/...)"
OUT="$MOD/src/main/java"
rm -rf "$OUT/uniffi"
cargo run --release --bin uniffi-bindgen -- generate \
  --library "target/release/lib${LIB}.dylib" \
  --language kotlin --out-dir "$OUT"

echo "==> 3/3 cross-compile .so per ABI into jniLibs"
rm -rf "$MOD/src/main/jniLibs"
TARGS=()
for abi in "${ABIS[@]}"; do TARGS+=(-t "$abi"); done
cargo ndk -o "$MOD/src/main/jniLibs" "${TARGS[@]}" build --release

echo "==> done: $MOD/src/main/jniLibs/{${ABIS[*]}}/lib${LIB}.so + $OUT/uniffi/"
