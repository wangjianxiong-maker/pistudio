#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
bash build.sh "$tmp"
/usr/bin/ditto -c -k --keepParent "$tmp/PiStudio Control.app" "$tmp/PiStudio-Control.zip"
if [[ -n ${PISTUDIO_NOTARY_PROFILE:-} ]]; then
  xcrun notarytool submit "$tmp/PiStudio-Control.zip" --keychain-profile "$PISTUDIO_NOTARY_PROFILE" --wait
  xcrun stapler staple "$tmp/PiStudio Control.app"
  rm "$tmp/PiStudio-Control.zip"
  /usr/bin/ditto -c -k --keepParent "$tmp/PiStudio Control.app" "$tmp/PiStudio-Control.zip"
fi
mv "$tmp/PiStudio-Control.zip" .
shasum -a 256 PiStudio-Control.zip | awk '{print $1}' > PiStudio-Control.zip.sha256
