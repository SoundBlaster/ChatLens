#!/usr/bin/env bash
# Safely update production billing settings and recreate only the API.
# Usage: ./scripts/set-prod-billing.sh show
#        ./scripts/set-prod-billing.sh price 1
#        ./scripts/set-prod-billing.sh enforce 0
#        ./scripts/set-prod-billing.sh enable
#        ./scripts/set-prod-billing.sh disable
set -euo pipefail

PROD_HOST="${PROD_HOST:-root@46.229.214.241}"
PROD_DIR="${PROD_DIR:-/opt/chatlens}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/chatlens_deploy_ed25519}"

ACTION="${1:-show}"
VALUE="${2:-}"

case "$ACTION" in
  show) ;;
  price)
    if [[ ! "$VALUE" =~ ^[1-9][0-9]{0,8}$ ]]; then
      echo "price must be a positive integer (1..999999999)" >&2
      exit 2
    fi
    ;;
  enforce)
    if [[ "$VALUE" != "0" && "$VALUE" != "1" ]]; then
      echo "enforce must be 0 or 1" >&2
      exit 2
    fi
    ;;
  enable|disable)
    VALUE=""
    ;;
  *)
    echo "usage: $0 show|enable|disable|price <stars>|enforce <0|1>" >&2
    exit 2
    ;;
esac

if [[ ! -r "$SSH_KEY" ]]; then
  echo "SSH key not readable: $SSH_KEY" >&2
  exit 1
fi

SSH=(ssh -i "$SSH_KEY" -o BatchMode=yes -o ConnectTimeout=20 "$PROD_HOST")
REMOTE="BILLING_ACTION='$ACTION' BILLING_VALUE='$VALUE' bash -s"

"${SSH[@]}" "$REMOTE" <<'REMOTE_SCRIPT'
set -euo pipefail
cd /opt/chatlens

action="$BILLING_ACTION"
value="${BILLING_VALUE:-}"
compose() {
  docker compose -p chatlens-prod -f docker-compose.prod.yml "$@"
}
read_key() {
  awk -F= -v k="$1" '$1 == k {sub(/^[^=]*=/, ""); print; exit}' .env
}
set_key() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  awk -v k="$key" -v v="$value" '
    BEGIN { done = 0 }
    index($0, k "=") == 1 { print k "=" v; done = 1; next }
    { print }
    END { if (!done) print k "=" v }
  ' .env > "$tmp"
  cat "$tmp" > .env
  rm -f "$tmp"
}

changed=0
if [[ "$action" != "show" ]]; then
  cp -a .env ".env.bak.$(date +%Y%m%d%H%M%S)"
fi

case "$action" in
  enable)
    set_key BILLING_ENABLED 1
    if [[ -z "$(read_key BILLING_SECRET)" ]]; then
      set_key BILLING_SECRET "$(openssl rand -hex 32)"
    fi
    changed=1
    ;;
  disable)
    set_key BILLING_ENABLED 0
    changed=1
    ;;
  price)
    set_key BILLING_PRICE_STARS "$value"
    changed=1
    ;;
  enforce)
    set_key BILLING_ENFORCE "$value"
    changed=1
    ;;
  show) ;;
esac

chmod 600 .env

if [[ "$changed" == "1" ]]; then
  echo "recreating api with docker-compose.prod.yml"
  compose up -d --no-deps api
  healthy=0
  for _ in $(seq 1 30); do
    if compose exec -T api node -e 'fetch("http://127.0.0.1:3000/health/ready").then(async r=>{if(!r.ok){console.error(await r.text());process.exit(1)}}).catch(e=>{console.error(e);process.exit(1)})' >/dev/null 2>&1; then
      healthy=1
      break
    fi
    sleep 2
  done
  if [[ "$healthy" != "1" ]]; then
    echo "api did not become healthy" >&2
    compose logs --tail=80 api >&2
    exit 1
  fi
fi

secret="$(read_key BILLING_SECRET)"
echo "BILLING_ENABLED=$(read_key BILLING_ENABLED)"
echo "BILLING_PRICE_STARS=$(read_key BILLING_PRICE_STARS)"
echo "BILLING_ENFORCE=$(read_key BILLING_ENFORCE)"
echo "BILLING_SECRET_SET=$([[ -n "$secret" ]] && echo yes || echo no)"
echo "BILLING_SECRET_LENGTH=${#secret}"
REMOTE_SCRIPT
