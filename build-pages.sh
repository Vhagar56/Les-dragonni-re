#!/bin/sh
set -eu
mkdir -p dist
cp -r index.html chat.html chat-config.json journal.html manifest.webmanifest assets data _headers _routes.json dist/
test -f dist/_routes.json
test -f 'functions/api/clan-live/[kind].js'
test -f functions/api/release-announcements.js
test -f dist/journal.html
test -f dist/manifest.webmanifest
