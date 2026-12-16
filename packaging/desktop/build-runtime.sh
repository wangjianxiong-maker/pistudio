#!/bin/bash
# Builds the standalone Next.js server and packs it into runtime.tar.
# Usage: build-runtime.sh <source copy dir> <output tar>   (run npm install there first)
set -euo pipefail
src=$(cd "$1" && pwd); out=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
cd "$src"
test -e .next/standalone/server.js && test "${SKIP_BUILD:-}" = 1 || NEXT_PRIVATE_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1 npm run build
cd .next/standalone
mkdir -p .next/static
cp -R ../static/. .next/static/
mkdir -p public
cp -R "$src/public/." public/
mkdir -p bundled-plugins
cp "$src"/bundled-plugins/* bundled-plugins/
cp "$src/bin/rotate-preview-secrets.js" .
# Not found by Next's file tracing: loaded at runtime.
mkdir -p node_modules/node-pty/prebuilds && cp -R "$src/node_modules/node-pty/prebuilds/darwin-arm64" node_modules/node-pty/prebuilds/
cp "$src/node_modules/quickjs-wasi/quickjs.wasm" node_modules/quickjs-wasi/
node -e 'const fs=require("fs"),p="package.json",m=JSON.parse(fs.readFileSync(p));m.name="pistudio-desktop-runtime";for(const k of ["scripts","bin","devDependencies","files","postinstall"])delete m[k];fs.writeFileSync(p,JSON.stringify(m,null,2))'
find . -name '.DS_Store' -delete
COPYFILE_DISABLE=1 tar --no-xattrs -cf "$out" .
