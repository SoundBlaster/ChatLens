# ChatLens (local service)

Local, Telegram-free implementation of the ChatLens core pipeline: a Telegram
community becomes a Board, fake webhook updates become Publications, and the
catalog exposes Listings. No real Telegram calls are made.

## Run

```sh
npm install
npm run dev            # tsx watch on http://127.0.0.1:3000, db .data/chatlens.db
# or
npm run build && npm start
```

Environment:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | bind host |
| `DATABASE_URL` | unset | PostgreSQL URL; when set, PostgreSQL is used |
| `DATABASE_PATH` | `.data/chatlens.db` | SQLite file when `DATABASE_URL` is unset (`:memory:` allowed) |
| `TELEGRAM_WEBHOOK_SECRET` | `local-dev-secret` | fake webhook secret header |
| `TELEGRAM_BOT_TOKEN` | unset | enables `/v1/auth/telegram` initData verification |

## Local quickstart

```sh
# 1. create a board (local fake admin)
curl -s -X POST localhost:3000/v1/boards \
  -H 'content-type: application/json' -H 'x-fake-admin: 1' \
  -d '{"config":{"schema_version":1,"name":"Jobs","source":{"chat_id":"-1001","topic_id":null},"access":"members","entity_schema":"vacancy_v1","allowed_domains":["example.com"],"publication":{"ttl_seconds":3600,"max_active_per_author":5,"moderation":"automatic","anonymous":true}}}'

# 2. deliver a fake webhook
curl -s -X POST localhost:3000/v1/telegram/webhook/bot \
  -H 'content-type: application/json' -H 'x-telegram-bot-api-secret-token: local-dev-secret' \
  -d '{"update_id":1,"message":{"message_id":1,"date":1790000000,"chat":{"id":-1001},"from":{"id":42},"text":"Role https://example.com/a","entities":[{"type":"url","offset":5,"length":21}]}}'

# 3. read the catalog as a member
curl -s localhost:3000/v1/boards/<boardId>/listings -H 'x-telegram-user-id: 42'
```

## Docker (local, PostgreSQL)

```sh
docker compose up -d --build   # db (postgres:16-alpine) + ChatLens on :3000
docker compose ps
docker compose logs -f chatlens
docker compose down            # add -v to also delete the database volume
```

The compose stack uses PostgreSQL via `DATABASE_URL`. Without `DATABASE_URL` the
service runs on SQLite (`DATABASE_PATH`), which is also what the default test
suite uses.

PostgreSQL integration tests (needs a reachable database):

```sh
TEST_DATABASE_URL=postgres://chatlens:test@127.0.0.1:55432/chatlens npm run test:pg
```

## Checks

```sh
npm run typecheck   # tsc --noEmit (strict)
npm test            # vitest, 53 tests
npm run build       # tsup -> dist/server-entry.js
```

Status, deviations and open questions: see `STATUS.md`, `BLOCKERS.md`,
`TRACEABILITY.md`.
