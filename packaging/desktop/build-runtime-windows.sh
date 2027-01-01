#!/bin/bash
# Packs the standalone Next.js server built for this project into runtime.tar
# for Windows x64. The JavaScript is platform-independent; the native modules
# are swapped. Needs a finished build (build-runtime.sh or `next build`) in the
# source copy and a `sharp` installed for win32/x64 next to it.
# Usage: build-runtime-windows.sh <source copy dir> <dir with win32 sharp> <output tar>
set -euo pipefail
src=$(cd "$1" && pwd); sharp=$(cd "$2" && pwd); out=$(cd "$(dirname "$3")" && pwd)/$(basename "$3")
stage=$(mktemp -d); trap 'rm -rf "$stage"' EXIT
cd "$src/.next/standalone"
mkdir -p bin/computer-use bin/browser-use
cp "$src/bin/computer-use/SKILL.md" bin/computer-use/
cp -R . "$stage/"; cd "$stage"
cp "$src/bin/browser-use/SKILL.md" bin/browser-use/
node "$src/packaging/desktop/bundle-browser.cjs" .
mkdir -p .next/static
cp -R "$src/.next/static/." .next/static/
mkdir -p public
cp -R "$src/public/." public/
cp "$src/bin/rotate-preview-secrets.js" .
# Not found by Next's file tracing: loaded at runtime.
mkdir -p node_modules/node-pty/prebuilds
cp -R "$src/node_modules/node-pty/prebuilds/win32-x64" node_modules/node-pty/prebuilds/
rm -rf node_modules/node-pty/prebuilds/darwin-arm64
cp "$src/node_modules/quickjs-wasi/quickjs.wasm" node_modules/quickjs-wasi/
rm -rf node_modules/@img/sharp-darwin-arm64 node_modules/@img/sharp-libvips-darwin-arm64
cp -R "$sharp/node_modules/@img/sharp-win32-x64" node_modules/@img/
node -e 'const fs=require("fs"),p="package.json",m=JSON.parse(fs.readFileSync(p));m.name="pistudio-desktop-runtime";for(const k of ["scripts","bin","devDependencies","files","postinstall"])delete m[k];fs.writeFileSync(p,JSON.stringify(m,null,2))'
find . -name '.DS_Store' -delete
COPYFILE_DISABLE=1 tar --no-xattrs -cf "$out" .
