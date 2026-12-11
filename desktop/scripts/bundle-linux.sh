#!/usr/bin/env bash
# Builds the Linux packages, and tries the packaging again when it fails.
#
#   desktop/scripts/bundle-linux.sh <bundles> [options for both tauri commands]
#   desktop/scripts/bundle-linux.sh deb,appimage --config src-tauri/tauri.editor-linux.conf.json
#
# Tauri downloads the AppImage's tools from GitHub while it packages and never
# asks twice, so one 504 there stopped the 0.10.1 release with everything else
# built. Only the packaging is tried again: code that does not compile fails at
# once, as before.
set -euo pipefail
cd "$(dirname "$0")/.."

bundles="$1"
shift

npm run tauri -- build --no-bundle "$@"

# Tauri writes the kind of package into the program while it makes each one,
# and the updater reads that to choose what to install. It puts the program
# back afterwards, but not when it fails. Trying again on what is left would
# ship a .deb that updates itself as an AppImage, with a warning and no error.
program=src-tauri/target/release/desktop
clean="$(mktemp)"
trap 'rm -f "$clean"' EXIT
cp "$program" "$clean"

for wait in 30 120 none; do
  if npm run tauri -- bundle --bundles "$bundles" "$@"; then
    exit 0
  fi
  [ "$wait" != none ] || break
  echo "::warning title=Packaging failed::Trying again in $wait seconds."
  sleep "$wait"
  cp "$clean" "$program"
done

echo "Packaging failed three times; the reason is above." >&2
exit 1
