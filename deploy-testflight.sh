#!/bin/bash
#
# Bread Chat — build a Release archive for TestFlight and open it in Xcode's
# Organizer, ready for you to click Distribute App → App Store Connect → Upload.
# Auto-bumps the iOS build number each run.
#
# This is an Expo (CocoaPods) project, so it archives the generated
# ios/BreadChat.xcworkspace directly. It deliberately does NOT run
# `expo prebuild`, because a fresh prebuild regenerates the Xcode project from
# app.json and would drop the DEVELOPMENT_TEAM that Xcode configured for
# signing. app.json stays the source of truth for the build number; the value
# is mirrored into the native Info.plist here so this archive picks it up.
#
# Usage:  ./deploy-testflight.sh
#
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

APP="BreadChat"
WORKSPACE="ios/$APP.xcworkspace"
SCHEME="$APP"
INFO_PLIST="ios/$APP/Info.plist"
ARCHIVE="build/$APP.xcarchive"

if [ ! -d "$WORKSPACE" ]; then
  echo "❌ $WORKSPACE not found. Run 'npx expo prebuild -p ios' first."; exit 1
fi

# 1. Bump ios.buildNumber in app.json (source of truth), then mirror into Info.plist.
echo "▶ Bumping iOS build number…"
NEXT=$(node -e '
  const fs = require("fs"), p = "app.json";
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  j.expo.ios = j.expo.ios || {};
  const next = String(parseInt(j.expo.ios.buildNumber || "1", 10) + 1);
  j.expo.ios.buildNumber = next;
  fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
  process.stdout.write(next);
')
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $NEXT" "$INFO_PLIST"
echo "  → build number now $NEXT"

# 2. Keep pods in sync with the current native project.
echo "▶ pod install…"
( cd ios && pod install >/dev/null )

# 3. Archive (Release). The Release build phase bundles the JS automatically.
echo "▶ Archiving Release (a few minutes)…"
rm -rf "$ARCHIVE"
LOG=/tmp/breadchat_archive.log
# CURRENT_PROJECT_VERSION=$NEXT so the NSE/share app-extension targets (which GENERATE
# their Info.plist from build settings) get the SAME CFBundleVersion as the app — App
# Store Connect rejects a build whose extension version differs from its parent app. The
# app target ignores this (it uses a literal CFBundleVersion in BreadChat/Info.plist).
if ! xcodebuild -workspace "$WORKSPACE" -scheme "$SCHEME" \
       -configuration Release -destination 'generic/platform=iOS' \
       -archivePath "$ARCHIVE" -allowProvisioningUpdates \
       CURRENT_PROJECT_VERSION="$NEXT" archive \
       > "$LOG" 2>&1; then
  echo "❌ Archive FAILED:"; grep -E "error:" "$LOG" | tail -25
  echo "Full log: $LOG"; exit 1
fi

# 4. Open the archive in Xcode's Organizer for manual upload.
open "$ARCHIVE"
MARKETING=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" \
              "$ARCHIVE/Products/Applications/$APP.app/Info.plist" 2>/dev/null)
echo ""
echo "✅ Archived Bread Chat $MARKETING ($NEXT) — Xcode Organizer is opening."
echo "   Now click:  Distribute App → App Store Connect → Upload"
echo "   • Keep 'Automatically manage signing'"
echo "   • Export compliance: NOT declared in Info.plist — App Store Connect will ask"
echo "     the encryption questions per build. Answer them there: standard encryption"
echo "     (Olm/Megolm) + file the annual self-classification report."
echo "   Then it processes in App Store Connect (~5–15 min) → TestFlight → Builds."
