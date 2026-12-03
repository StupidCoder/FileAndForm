#!/bin/sh
set -eu

cd "$(dirname "$0")"
export GOWORK=off
export GOTOOLCHAIN=go1.23.6
site=../../site/pocket-cabinet
runtime="$(go env GOROOT)/misc/wasm/wasm_exec.js"

GOOS=js GOARCH=wasm go build -trimpath -ldflags '-s -w' -o "$site/characters.wasm" .
chmod 644 "$site/characters.wasm"
cp "$runtime" "$site/wasm_exec.js"
