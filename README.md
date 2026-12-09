# ChatLens (local service)

ChatLens core pipeline: a Telegram community becomes a Board, updates become
Publications, and the Mini App exposes Listings, subscriptions and optional
cloud billing. It runs locally without Telegram or against real Telegram
polling/webhook when configured.

Operational nuances (VPN/proxy, Telegram polling, data quirks, ports):
[docs/OPERATIONS.md](docs/OPERATIONS.md).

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
| `TELEGRAM_MODE` | `off` | `off`, `polling`, or `webhook` |
| `TELEGRAM_WEBHOOK_SECRET` | `local-dev-secret` | webhook secret header; required explicitly in webhook mode |
| `TELEGRAM_WEBHOOK_URL` | unset | public HTTPS webhook URL for `TELEGRAM_MODE=webhook` |
| `TELEGRAM_BOT_TOKEN` | unset | enables `/v1/auth/telegram`, bot delivery and webhook registration |
| `BILLING_ENABLED` | `0` | enable cloud Stars billing routes (keep `0` for self-hosted) |
| `BILLING_PRICE_STARS` | unset | positive integer Stars price when billing is enabled |
| `BILLING_SECRET` | unset | HMAC secret for signed invoice payloads |
| `BILLING_INVOICE_TTL_SECONDS` | `2592000` | signed invoice payload lifetime |
| `BILLING_PRODUCT_TITLE` / `_DESCRIPTION` | ChatLens Board | Telegram invoice title/description (`{board}` in description) |
| `BILLING_ENFORCE` | `0` | `1` closes an unpaid/expired Board; `0` keeps access open for staged testing |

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

## Mini App (web)

```sh
npm install --prefix web
npm run dev:web      # http://127.0.0.1:5174, proxies /v1 to the API on :3000
npm run build:web    # static build in web/dist
npm run test:e2e     # Playwright browser e2e (starts local SQLite API + Vite)
```

First run: `npx playwright install chromium`.

Open `http://127.0.0.1:5174/?board=<boardId>` (or set the board id in the UI).
For local development set a Telegram user id and the `admin` toggle; inside a
real Telegram WebApp the `initData` is exchanged at `/v1/auth/telegram`.

Member tabs are Каталог, Избранное, Подписки, Мои and Правила. Administrators
also see the billing panel and the «Белый список ссылок» editor; pasting a full
`https://...` URL stores only its hostname, and subdomains match by suffix.

### Layout checks

`web/scripts/screenshots.sh "http://127.0.0.1:5174/?board=<boardId>"` captures
234/312/375/768px screenshots with headless Chromium in Docker (no browser
install on the host) into `/tmp/chatlens-shots`. Override widths with
`WIDTHS="234 312"`. This is how narrow Telegram viewports are checked.

## Real Telegram (local, polling)

1. In BotFather: `/newbot`, then `/setprivacy` → Disable, and add the bot as an
   admin of a test group.
2. Put the token in `.env` (gitignored): `TELEGRAM_BOT_TOKEN=...`,
   `TELEGRAM_MODE=polling`, `TELEGRAM_INSTANCE=default`.
3. Find the group `chat_id` (e.g. via `getUpdates`) and create a Board with that
   `source.chat_id`.
4. Run `npm run dev` (SQLite) or `docker compose up -d --build` (PostgreSQL;
   compose reads `.env`).

If Telegram is only reachable through a local HTTP proxy (e.g. Happ), run the
polling process on the host with the proxy env:

```sh
HTTPS_PROXY=http://127.0.0.1:10809 scripts/telegram-poll.sh
```

This writes to PostgreSQL on `127.0.0.1:5433` (the compose db port) and serves
its own API on `:3001`.

Polling calls `deleteWebhook` first. Group messages with a real `from` become
active under automatic moderation; channel posts have no author and are stored
as `pending` (quarantine), so they need an admin approve.

### Webhook mode (optional production path)

```sh
TELEGRAM_MODE=webhook
TELEGRAM_WEBHOOK_SECRET=<random secret>
TELEGRAM_WEBHOOK_URL=https://chatlens.example/v1/telegram/webhook/default
```

On startup the API calls `setWebhook` with that URL, the secret and the allowed
update types. The URL must be public HTTPS; the secret must be set explicitly.
Webhook and polling are mutually exclusive — never run both for one bot. If
registration fails, startup fails instead of silently receiving nothing.

## Cloud billing (optional)

Billing is **off by default** and must stay off for self-hosted deployments.
Enable it only on the cloud instance:

```sh
BILLING_ENABLED=1
BILLING_PRICE_STARS=1
BILLING_SECRET=<random secret>
```

`GET /v1/boards/:id/billing` returns entitlement status for an Administrator.
The admin Mini App shows the billing status and a «Получить счёт» button when
billing is enabled. `POST /v1/boards/:id/billing/invoice` returns a Stars XTR `invoice_link`; only
`successful_payment` delivered by Telegram activates a one-time 30-day
entitlement. Invoice results are never trusted by the client. With
`BILLING_ENFORCE=1`, an expired Board is read-only for Administrators and closed
to Members; rows are retained. The default `BILLING_ENFORCE=0` keeps the
billing panel/invoice flow testable without blocking access yet.

When a refund is issued, use the operator reconciliation path (the script calls
official Telegram `refundStarPayment`, then recomputes local entitlement):

```sh
npm run billing:reconcile -- <telegram_payment_charge_id> --refund-stars
```

Run it without `--refund-stars` if the Stars refund was already issued manually.
Recurring Stars subscriptions are out of scope; use `editUserStarSubscription`
manually only after extending the data model.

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
