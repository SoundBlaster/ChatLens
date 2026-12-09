#!/usr/bin/env bash
# Deploy ChatLens to the Timeweb production host.
# Always uses docker-compose.prod.yml; never the local compose project.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROD_HOST="${PROD_HOST:-root@46.229.214.241}"
PROD_DIR="${PROD_DIR:-/opt/chatlens}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/chatlens_deploy_ed25519}"
PUBLIC_URL="${PUBLIC_URL:-https://chatlens.specgraph.tech/}"

SSH=(ssh -i "$SSH_KEY" -o BatchMode=yes -o ConnectTimeout=20 "$PROD_HOST")
RSYNC_SSH="ssh -i $SSH_KEY -o BatchMode=yes -o ConnectTimeout=20"
COMPOSE="docker compose -p chatlens-prod -f docker-compose.prod.yml"

EXCLUDES=(
  --exclude=.git/
  --exclude=.env
  --exclude=node_modules/
  --exclude=web/node_modules/
  --exclude=dist/
  --exclude=web/dist/
  --exclude=test-results/
  --exclude=playwright-report/
  --exclude=coverage/
  --exclude=.data/
  --exclude='*.log'
)

retry() {
  local attempts="$1"
  shift
  local n=1
  until "$@"; do
    if (( n >= attempts )); then
      echo "failed after ${attempts} attempts: $*" >&2
      return 1
    fi
    echo "attempt ${n}/${attempts} failed; retrying in 5s" >&2
    n=$((n + 1))
    sleep 5
  done
}

if [[ ! -r "$SSH_KEY" ]]; then
  echo "SSH key not readable: $SSH_KEY" >&2
  exit 1
fi

if [[ ! -f "$ROOT/docker-compose.prod.yml" || ! -f "$ROOT/package.json" ]]; then
  echo "run this script from the ChatLens repository" >&2
  exit 1
fi

echo "syncing ${ROOT} -> ${PROD_HOST}:${PROD_DIR}"
retry 4 rsync -az --chown=1000:1000 "${EXCLUDES[@]}" \
  -e "$RSYNC_SSH" "$ROOT/" "$PROD_HOST:$PROD_DIR/"

echo "building and starting db/api/web with docker-compose.prod.yml"
retry 2 "${SSH[@]}" "cd '$PROD_DIR' && $COMPOSE up -d --build db api web"

echo "checking health"
healthy=0
for _ in $(seq 1 30); do
  if "${SSH[@]}" "cd '$PROD_DIR' && $COMPOSE exec -T api node -e 'fetch(\"http://127.0.0.1:3000/health/ready\").then(async r=>{console.log(r.status, await r.text()); if(!r.ok) process.exit(1)}).catch(e=>{console.error(e); process.exit(1)})'"; then
    healthy=1
    break
  fi
  sleep 2
done
if [[ "$healthy" != "1" ]]; then
  echo "api did not become healthy" >&2
  "${SSH[@]}" "cd '$PROD_DIR' && $COMPOSE logs --tail=80 api" >&2 || true
  exit 1
fi

echo "checking production data is present"
"${SSH[@]}" "cd '$PROD_DIR' && $COMPOSE exec -T db psql -U chatlens -d chatlens -Atc 'select (select count(*) from boards), (select count(*) from publications), (select count(*) from payments);'"

if [[ "${SKIP_PUBLIC_CHECK:-0}" != "1" ]]; then
  echo "checking ${PUBLIC_URL}"
  curl -fsS -o /dev/null "$PUBLIC_URL"
fi

echo "deploy complete: ${PROD_HOST}:${PROD_DIR}"
