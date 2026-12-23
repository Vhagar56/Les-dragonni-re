#!/bin/sh
set -eu
mkdir -p dist
cp -r index.html chat.html chat-config.json assets data _headers _routes.json dist/
test -f dist/_routes.json
test -f 'functions/api/clan-live/[kind].js'
