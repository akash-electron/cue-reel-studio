#!/bin/bash
# Builds "Cue.app" (renamed Electron whose app = this folder). Run once after npm install.
set -e; cd "$(dirname "$0")"
[ -d node_modules/electron/dist/Electron.app ] || node node_modules/electron/install.js
rm -rf "Cue.app"; cp -R node_modules/electron/dist/Electron.app "Cue.app"
cd "Cue.app/Contents"; rm -rf Resources/app Resources/default_app.asar; ln -s ../../../ Resources/app
for k in CFBundleName CFBundleDisplayName; do /usr/libexec/PlistBuddy -c "Set :$k 'Cue'" Info.plist 2>/dev/null || /usr/libexec/PlistBuddy -c "Add :$k string 'Cue'" Info.plist; done
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.develectron.cue" Info.plist
cd ../..; mkdir -p data/i.iconset
[ -f data/icon1024.png ] || node -e "require('fs').writeFileSync('data/icon1024.png',require('./app/png').icon(1024,'app'))"
for s in 16 32 128 256 512; do sips -z $s $s data/icon1024.png --out data/i.iconset/icon_${s}x${s}.png >/dev/null; sips -z $((s*2)) $((s*2)) data/icon1024.png --out data/i.iconset/icon_${s}x${s}@2x.png >/dev/null; done
iconutil -c icns data/i.iconset -o "Cue.app/Contents/Resources/electron.icns"; rm -rf data/i.iconset
codesign --force --deep -s - "Cue.app" 2>&1 | tail -1 || true
echo "built Cue.app"
