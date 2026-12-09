#!/usr/bin/env bash
# Capture the ChatLens Mini App at several viewport widths using headless
# Chromium inside Docker (no browser install on the host).
#
# Usage:
#   web/scripts/screenshots.sh "http://127.0.0.1:5174/?board=<id>"
#   WIDTHS="234 312 375 768" web/scripts/screenshots.sh "<url>"
#   SHOTS_DIR=/tmp/my-shots web/scripts/screenshots.sh "<url>"
set -euo pipefail

URL="${1:-}"
if [ -z "$URL" ]; then
  echo "usage: $0 <url>" >&2
  exit 2
fi

WIDTHS="${WIDTHS:-234 312 375 768}"
SHOTS_DIR="${SHOTS_DIR:-/tmp/chatlens-shots}"
mkdir -p "$SHOTS_DIR"

for width in $WIDTHS; do
  file="${SHOTS_DIR}/w${width}.png"
  echo "capturing ${width}px -> ${file}"
  docker run --rm --network host -v "${SHOTS_DIR}:/shots" zenika/alpine-chrome:latest \
    --no-sandbox --headless --disable-gpu --hide-scrollbars \
    --virtual-time-budget=5000 --window-size="${width},1100" \
    --screenshot="/shots/w${width}.png" "$URL" >/dev/null 2>&1
  if [ ! -s "$file" ]; then
    echo "error: no screenshot produced for ${width}px (is the UI reachable at ${URL}?)" >&2
    exit 1
  fi
done

echo "done: ${SHOTS_DIR}"
