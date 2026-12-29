#!/bin/sh
# Puts together what the web image runs, after "STANDALONE=1 npm run build": Next leaves
# the static files and public/ out of .next/standalone.
#   sh scripts/standalone.sh <new folder>, then: node server.js there
set -eu
cp -r .next/standalone "$1"
cp -r .next/static "$1/.next/static"
cp -r public "$1/public"
