#!/usr/bin/env bash
# Builds the iPhone version for the store, signs it with a certificate that Apple keeps, and sends it to TestFlight.
# Without the Apple account's key it only checks that the store version can be built. See docs/STORES.md.
set -euo pipefail
archive="$RUNNER_TEMP/Alprax.xcarchive"
build=(xcodebuild archive -project ios/App/App.xcodeproj -scheme App -configuration Release -destination 'generic/platform=iOS'
  -archivePath "$archive" CURRENT_PROJECT_VERSION="$APP_BUILD" -quiet)

if [ -z "${APPLE_API_KEY:-}" ]; then
  echo "::warning::No Apple key is saved, so nothing is sent to TestFlight. This only shows that the build works."
  "${build[@]}" CODE_SIGNING_ALLOWED=NO
else
  key="$RUNNER_TEMP/apple-key.p8"
  (umask 077; printf '%s\n' "$APPLE_API_KEY" > "$key")
  account=(-allowProvisioningUpdates -authenticationKeyPath "$key" -authenticationKeyID "$APPLE_API_KEY_ID" -authenticationKeyIssuerID "$APPLE_API_ISSUER_ID")
  # Only with the paid account can Apple allow notices while the app is closed.
  if [[ ",${VITE_PHONE_NOTICES:-}," == *,iphone,* ]]; then build+=(NOTICES_ENTITLEMENTS=Notices.entitlements); fi
  "${build[@]}" "${account[@]}" DEVELOPMENT_TEAM="$APPLE_TEAM_ID"
fi

# What the store reads from the app itself.
app="$archive/Products/Applications/App.app"
read_plist() { /usr/libexec/PlistBuddy -c "Print $1" "$app/Info.plist"; }
[ "$(read_plist :CFBundleIdentifier)" = com.alprax.app ]
[ "$(read_plist :CFBundleVersion)" = "$APP_BUILD" ]
test -f "$app/PrivacyInfo.xcprivacy"
echo "Built $(read_plist :CFBundleShortVersionString) ($APP_BUILD) with $(read_plist :DTSDKName) for iOS $(read_plist :MinimumOSVersion) and later"
[ -n "${APPLE_API_KEY:-}" ] || exit 0

cat > "$RUNNER_TEMP/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$RUNNER_TEMP/export.plist" -exportPath "$RUNNER_TEMP/export" "${account[@]}"
