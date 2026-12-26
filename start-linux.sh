#!/bin/sh
cd "$(dirname "$0")" || exit 1
PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
if ! command -v node >/dev/null; then
  echo "This needs Node.js, which is free. Install the LTS version from https://nodejs.org"
  echo "Then open this file again."
  exit 1
fi
exec node server.js
