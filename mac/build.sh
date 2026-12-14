#!/bin/bash
# Builds "Open EIC.app" into dist/: compiles the Mac window (main.swift),
# draws the icon, and bundles the planner plus this Mac's Node binary so
# the app runs on its own. Usage: mac/build.sh   (from anywhere)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/dist"
APP="$OUT/Open EIC.app"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
VERSION="$(node -p "require('$ROOT/package.json').version")"
NODE_BIN="${NODE_BIN:-$(command -v node)}"

echo "Building Open EIC $VERSION"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/app"

# icon
swift "$ROOT/mac/make-icon.swift" "$WORK/icon.png" 1024
mkdir -p "$WORK/icon.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s "$WORK/icon.png" --out "$WORK/icon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$WORK/icon.png" --out "$WORK/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$WORK/icon.iconset" -o "$APP/Contents/Resources/AppIcon.icns"
cp "$WORK/icon.png" "$ROOT/public/app-icon.png"

# the window
swiftc -O -o "$APP/Contents/MacOS/Open EIC" "$ROOT/mac/main.swift" -framework AppKit -framework WebKit

# the planner and Node
cp -R "$ROOT/public" "$ROOT/server.js" "$ROOT/auth.js" "$ROOT/activity.js" "$ROOT/package.json" "$ROOT/LICENSE" "$ROOT/THIRD-PARTY-NOTICES" "$APP/Contents/Resources/app/"
cp "$NODE_BIN" "$APP/Contents/Resources/node"
chmod +x "$APP/Contents/Resources/node"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Open EIC</string>
  <key>CFBundleDisplayName</key><string>Open EIC</string>
  <key>CFBundleIdentifier</key><string>com.kcikcreative.open-eic</string>
  <key>CFBundleExecutable</key><string>Open EIC</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>NSLocalNetworkUsageDescription</key><string>Open EIC shares a read-only phone view of the patch with devices on your network.</string>
  <key>NSHumanReadableCopyright</key><string>Copyright (c) 2026 kcikcreative33. Open EIC License.</string>
</dict></plist>
PLIST

codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || echo "(ad-hoc signing skipped)"
echo "Built $APP"
