#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
out=${1:?absolute output directory required}
[[ $out = /* ]]
mkdir -p "$out"
tmp=$(mktemp -d "$out/.computer.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
app="$tmp/PiStudio Control.app"
mkdir -p "$app/Contents/MacOS"
cp Info.plist "$app/Contents/"
/usr/bin/xcrun swiftc -swift-version 5 -target arm64-apple-macos12 -O main.swift Desktop.swift Transport.swift -o "$app/Contents/MacOS/PiStudioControl"
/usr/bin/codesign --force --options runtime -s "${PISTUDIO_CONTROL_IDENTITY:--}" "$app"
/usr/bin/codesign --verify --strict "$app"
# The destination is a fresh, versioned directory. Never replace a running app.
test ! -e "$out/PiStudio Control.app"
mv "$app" "$out/"
