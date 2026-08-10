#!/usr/bin/env bash
#
# Bread Chat — build a signed Release APK for sideloading to Android friends.
# The Android sibling of deploy-testflight.sh (iOS). Run whenever you need a
# fresh APK to hand out.
#
# What it does:
#   1. Bumps android.versionCode in app.json (the source of truth) so installed
#      users can update IN PLACE — Android refuses to install a same-or-lower
#      versionCode over an existing app.
#   2. Rebuilds the shared Rust core for Android (build-android.sh). MANDATORY
#      after ANY change under modules/native-matrix/rust/**, or the native half
#      silently ships STALE — the exact trap that build-apple.sh guards on iOS.
#      Skip with --skip-rust only when you KNOW the Rust is unchanged.
#   3. Assembles a Release APK via Gradle, signed with a STABLE keystore so each
#      build can update the previous one (Android ties updates to the signing key).
#
# Usage:
#   ./create-apk.sh               # bump, rebuild Rust, build a signed release APK
#   ./create-apk.sh --skip-rust   # skip the slow (~20-30 min) Rust cross-compile
#   ./create-apk.sh --no-bump     # keep the current versionCode
#   ./create-apk.sh --prebuild    # regenerate android/ from app.json first
#                                 #   (needed after changing app.json android config)
#
# Keystore (auto-created on first run, then reused — BACK IT UP):
#   Override via env: KEYSTORE_FILE, KEYSTORE_PASS, KEY_ALIAS, KEY_PASS
#   Default file: ~/.bread-chat/bread-release.keystore (kept OUT of the repo).
#   ⚠️  Lose this keystore and you can NEVER update installed users again — they
#       would have to uninstall + reinstall. Keep a backup off this machine.
#
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

SKIP_RUST=0; NO_BUMP=0; FORCE_PREBUILD=0
for arg in "$@"; do
  case "$arg" in
    --skip-rust) SKIP_RUST=1 ;;
    --no-bump)   NO_BUMP=1 ;;
    --prebuild)  FORCE_PREBUILD=1 ;;
    -h|--help)   sed -n '2,33p' "$0"; exit 0 ;;
    *) echo "❌ Unknown option: $arg (see --help)"; exit 2 ;;
  esac
done

# Stable signing keystore (env-overridable). Defaults are fine for sideloading to
# friends; set your own passwords via env for anything you care about.
KEYSTORE_FILE="${KEYSTORE_FILE:-$HOME/.bread-chat/bread-release.keystore}"
KEYSTORE_PASS="${KEYSTORE_PASS:-breadchat}"
KEY_ALIAS="${KEY_ALIAS:-bread}"
KEY_PASS="${KEY_PASS:-$KEYSTORE_PASS}"

# 1. Bump android.versionCode in app.json (source of truth); read versionName back.
echo "▶ Resolving version…"
read -r VCODE VNAME < <(NO_BUMP="$NO_BUMP" node -e '
  const fs = require("fs"), p = "app.json";
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  j.expo.android = j.expo.android || {};
  const bump = process.env.NO_BUMP === "0";
  const cur = parseInt(j.expo.android.versionCode || 0, 10);
  const next = bump ? cur + 1 : (cur || 1);
  j.expo.android.versionCode = next;
  if (bump) fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
  // Trailing newline is required: without it `read` returns EOF (exit 1) and set -e aborts.
  console.log(next + " " + (j.expo.version || "1.0.0"));
')
echo "  → versionCode $VCODE, versionName $VNAME"

# 2. Rebuild the Rust core for Android (unless explicitly skipped).
if [ "$SKIP_RUST" -eq 0 ]; then
  echo "▶ Building Rust core for Android (build-android.sh — slow, disk-heavy)…"
  bash modules/native-matrix/rust/build-android.sh
else
  echo "▶ Skipping Rust rebuild (--skip-rust). Make sure the staged .so matches your Rust!"
fi

# 3. Ensure the native android/ project exists (prebuild generates it; it's gitignored).
if [ "$FORCE_PREBUILD" -eq 1 ] || [ ! -f android/gradlew ]; then
  echo "▶ expo prebuild -p android…"
  npx expo prebuild -p android --no-install
fi

# 4. Ensure a stable release keystore exists (create once, then reuse forever).
if [ ! -f "$KEYSTORE_FILE" ]; then
  echo "▶ No keystore at $KEYSTORE_FILE — generating one (RSA 2048, ~27 yrs)…"
  mkdir -p "$(dirname "$KEYSTORE_FILE")"
  keytool -genkeypair -v -keystore "$KEYSTORE_FILE" -alias "$KEY_ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KEYSTORE_PASS" -keypass "$KEY_PASS" \
    -dname "CN=Bread Chat, O=Bread Chat"
  echo "  ⚠️  BACK UP $KEYSTORE_FILE — losing it means installed users can never update."
fi

# 5. Assemble the signed Release APK. Signing + version are injected as Gradle
#    properties, so this works on the prebuild-generated project without editing it.
echo "▶ Assembling Release APK (a few minutes)…"
( cd android && ./gradlew :app:assembleRelease \
    -Pandroid.injected.signing.store.file="$KEYSTORE_FILE" \
    -Pandroid.injected.signing.store.password="$KEYSTORE_PASS" \
    -Pandroid.injected.signing.key.alias="$KEY_ALIAS" \
    -Pandroid.injected.signing.key.password="$KEY_PASS" \
    -Pandroid.injected.version.code="$VCODE" \
    -Pandroid.injected.version.name="$VNAME" )

# 6. Copy the APK somewhere obvious.
SRC="android/app/build/outputs/apk/release/app-release.apk"
if [ ! -f "$SRC" ]; then
  echo "❌ Expected signed APK not found at $SRC."
  echo "   (An -unsigned.apk here means signing didn't apply — check the keystore env.)"
  exit 1
fi
mkdir -p build
OUT="build/bread-chat-${VNAME}-${VCODE}.apk"
cp "$SRC" "$OUT"

echo ""
echo "✅ APK ready: $OUT  (versionCode $VCODE, signed)"
echo "   Send it to your Android friends — they tap it to install / update in place."
echo "   First install: they may need to allow 'Install unknown apps' for their"
echo "   browser or Files app. Same signing key = future builds update cleanly."
