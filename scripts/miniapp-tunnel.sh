#!/usr/bin/env bash
# Expose the local Mini App over HTTPS (Pinggy SSH tunnel) and set the bot menu
# button. cloudflared/QUIC does not work through the current VPN; Pinggy over
# SSH:443 does.
#
# Usage: scripts/miniapp-tunnel.sh <boardId> [localPort]
# Requires .env with TELEGRAM_BOT_TOKEN. Free Pinggy tunnels expire (~60 min).
set -euo pipefail
cd "$(dirname "$0")/.."

BOARD_ID="${1:?usage: miniapp-tunnel.sh <boardId> [localPort]}"
LOCAL_PORT="${2:-5174}"
LOG="${TUNNEL_LOG:-/tmp/opencode/pinggy.log}"

set -a
[ -f .env ] && . ./.env
set +a

pkill -f 'ssh.*a\.pinggy\.io' 2>/dev/null || true
sleep 1
setsid ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
  -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=30 \
  -p 443 -R0:localhost:${LOCAL_PORT} a.pinggy.io >"$LOG" 2>&1 </dev/null &

URL=""
for _ in $(seq 1 30); do
  URL=$(grep -oE 'https://[a-zA-Z0-9._-]+' "$LOG" 2>/dev/null | grep -v dashboard | head -1 || true)
  [ -n "$URL" ] && break
  sleep 1
done
if [ -z "$URL" ]; then
  echo "tunnel URL not found; see $LOG" >&2
  exit 1
fi

if [ -n "${TELEGRAM_BOT_TOKEN:-}" ]; then
  NODE_USE_ENV_PROXY="${NODE_USE_ENV_PROXY:-1}" \
  HTTPS_PROXY="${HTTPS_PROXY:-http://127.0.0.1:10809}" \
  TUNNEL="$URL" BOARD="$BOARD_ID" node -e '
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const url = process.env.TUNNEL + "/?board=" + process.env.BOARD;
    fetch("https://api.telegram.org/bot" + token + "/setChatMenuButton", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ menu_button: { type: "web_app", text: "Каталог", web_app: { url } } }),
    }).then(async (r) => {
      const body = await r.json();
      if (!body.ok) { console.error("setChatMenuButton failed:", body.description); process.exit(1); }
      console.log("menu button set:", url);
    }).catch((error) => { console.error(error.message); process.exit(1); });
  '
fi

echo "Mini App: ${URL}/?board=${BOARD_ID}"
