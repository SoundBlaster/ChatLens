#!/usr/bin/env bash
# Run Telegram getUpdates polling on the host (useful when Telegram is reached
# through a local proxy such as Happ: HTTPS_PROXY=http://127.0.0.1:10809).
#
# Requires .env with TELEGRAM_BOT_TOKEN. Writes to PostgreSQL on
# 127.0.0.1:5433 (docker compose db port); override DATABASE_URL to change.
set -euo pipefail
cd "$(dirname "$0")/.."

set -a
[ -f .env ] && . ./.env
set +a

export TELEGRAM_MODE=polling
export TELEGRAM_INSTANCE="${TELEGRAM_INSTANCE:-default}"
export PORT="${POLLER_PORT:-3001}"
export HOST="${POLLER_HOST:-127.0.0.1}"
export DATABASE_URL="${DATABASE_URL:-postgres://chatlens:${POSTGRES_PASSWORD:-chatlens}@127.0.0.1:5433/chatlens}"
export NODE_USE_ENV_PROXY="${NODE_USE_ENV_PROXY:-1}"
export HTTPS_PROXY="${HTTPS_PROXY:-http://127.0.0.1:10809}"
export HTTP_PROXY="${HTTP_PROXY:-$HTTPS_PROXY}"

exec ./node_modules/.bin/tsx src/server-entry.ts
