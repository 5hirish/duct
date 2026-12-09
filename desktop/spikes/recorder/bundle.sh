#!/bin/sh
# Wrap the spike in an app with its own bundle id, so macOS asks for Screen Recording, the
# microphone and Input Monitoring in the app's name instead of the terminal's (or editor's).
# The way Duct.app will be asked.
#
#   ./bundle.sh                       build target/Recorder Spike.app
#   ./bundle.sh run <command> [args]  build, then run it through `open` and print what it printed
#   ./bundle.sh forget                reset every permission the app was given
set -eu
cd "$(dirname "$0")"
ID=ai.getduct.recorder-spike
APP="target/Recorder Spike.app"

if [ "${1:-}" = forget ]; then
  for s in ScreenCapture Microphone ListenEvent Camera; do tccutil reset "$s" "$ID" >/dev/null || true; done
  echo "permissions for $ID reset"
  exit 0
fi

cargo build --quiet 2>/dev/null || cargo build
mkdir -p "$APP/Contents/MacOS"
cp target/debug/recorder-spike "$APP/Contents/MacOS/recorder-spike"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>$ID</string>
  <key>CFBundleName</key><string>Recorder Spike</string>
  <key>CFBundleExecutable</key><string>recorder-spike</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>NSMicrophoneUsageDescription</key><string>Records your voice on its own track.</string>
  <key>NSCameraUsageDescription</key><string>Records your camera as its own file.</string>
</dict></plist>
PLIST
codesign --force --sign - "$APP" 2>/dev/null

[ "${1:-}" = run ] || { echo "built $APP"; exit 0; }
shift
log="$(pwd)/out/bundle.log"
mkdir -p out
: > "$log"
open -n --env SPIKE_DIR="$(pwd)" --stdout "$log" --stderr "$log" "$APP" --args "$@"
# `open -W` loses a run that ends in under a second, so wait on the process instead.
sleep 1
while pgrep -f "$APP/Contents/MacOS/recorder-spike" >/dev/null; do sleep 0.5; done
cat "$log"
