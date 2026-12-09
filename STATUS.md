# STATUS

Date: 2026-12-09
Mode: local service, no real Telegram (fake webhook + fake membership headers)
Runtime: Node 22.23.5, strict TypeScript, Fastify 5.6.2
Storage: PostgreSQL (`pg`) when `DATABASE_URL` is set; SQLite (`node:sqlite`) fallback for zero-dependency local runs and tests
Dependencies pinned with `--save-exact`; `package-lock.json` present.

## Actual results (commands run)

| Command | Result |
|---|---|
| `npm install --save-exact ...` | ok, lockfile written |
| `npm run typecheck` (`tsc --noEmit`) | exit 0 |
| `npm test` (`vitest run`) | 9 files, **58 passed** |
| `npm run build` (`tsup`) | success, `dist/server-entry.js` |
| `TEST_DATABASE_URL=... npm run test:pg` | 6 tests passed against a real `postgres:16-alpine` container |
| built-server smoke on `:3011` (SQLite) | board 201, webhook 200 (`inserted:1`), listings 200 (1 item, no `authorKey`/`messageId` leaked) |
| `docker compose up -d --build` | **verified**: `db` (postgres:16-alpine) healthy + `chatlens-local-chatlens-1` `Up (healthy)`; `/health/ready` → `engine: postgres`; smoke: board 201, webhook `inserted:1`, listings 1, export `bundle_schema_version:1`, import-bundle `imported:1` then `imported:0/skipped:1`; DB rows `boards=2, publications=2, board_configs=2` |

Test breakdown: domain.config 5, domain.url 5, domain.templates 4,
domain.lifecycle 5, domain.auth 5, ingestion.extract 3, ingestion.process 6,
storage (SQLite) 10, api 15 = 58 default; plus `storage.pg` 6 gated by
`TEST_DATABASE_URL` (skipped by default).

No linter is configured yet; `tsc --noEmit` is the static gate. No commits were
made (commit requires explicit authorization).

## Implemented (maps to specs)

- `CL-SPEC-0002 Board/config`: strict config validation (unknown fields,
  invalid domain, TTL<=0, quota<1 rejected), versioned board creation and
  `PATCH /v1/boards/:id` with `expectedVersion` (409 on stale), immutable
  `board_configs` history.
- `CL-SPEC-0003 Access/identity`: initData HMAC + constant-time compare, stale
  (`>300s`) and forged rejection; fake header-based membership for local mode;
  board-scoped reads; no identity leak in catalog output.
- `CL-SPEC-0004 Ingestion`: UTF-16 URL entity extraction (text, text_link,
  caption_entities), HTTPS normalization (tracking stripped, semantic query
  kept, credentials/nonstandard ports rejected, domain allowlist), transactional
  upsert, duplicate suppression, edit reconciliation, per-author quota, TTL,
  unknown-author quarantine.
- `CL-SPEC-0005 Backfill`: local import service with counters
  (read/skipped/link/duplicate/expired/published/errors), idempotent repeats,
  expired history not published and not charged to quota.
- `CL-SPEC-0006 Catalog`: canonical-URL dedupe (newest active occurrence),
  visibility filter (active, not expired, source not unavailable), keyset
  pagination, q search, favorites, mine, admin hide/approve.
- `CL-SPEC-0009 Portability`: admin `GET /v1/boards/:id/export` returns a
  versioned bundle (`bundle_schema_version: 1`) with board config and
  publications, excluding the board secret; `POST /v1/boards/:id/import-bundle`
  imports it idempotently (synthetic deterministic message ids) into another
  board.
- Storage: `Repository` interface with `PgRepository` (PostgreSQL schema,
  migrations on startup, `SELECT ... FOR UPDATE` board lock for quota) and
  `SqliteRepository` fallback; factory picks PG when `DATABASE_URL` is set.
- Scaffold: health `/health/live` and `/health/ready` (reports `engine`),
  schema + indexes on both stores.

## API implemented

`GET /health/live`, `GET /health/ready`,
`POST /v1/auth/telegram`, `POST /v1/boards`, `GET /v1/boards/:id`, `PATCH /v1/boards/:id`,
`POST /v1/telegram/webhook/:instance`,
`POST /v1/boards/:id/import`,
`GET /v1/boards/:id/export`,
`POST /v1/boards/:id/import-bundle`,
`GET /v1/boards/:id/listings`,
`GET /v1/boards/:id/mine`,
`GET/PUT/DELETE /v1/boards/:id/favorites[/:listingId]`,
`POST /v1/boards/:id/listings/:listingId/hide|approve`.

## Not implemented yet

- Job queue / worker leasing (`SKIP LOCKED`), asynchronous enrichment.
- Real `getChatMember` membership, session store, `chat_member` invalidation,
  per-bot webhook secret verification.
- Source enrichment adapters + SSRF-safe fetch; `source_status` stays `unknown`.
- Subscriptions/outbox/bot delivery, Stars billing/entitlement, rate limiting,
  CSRF, real Telegram integration.
- A true concurrent multi-process quota race test is not run; Postgres uses a
  board-row lock, SQLite uses a single connection.

## Known limitations (carried from specs)

Bot API history/deletion limits, sendMessage exactly-once ambiguity, external
site availability, and payment reconciliation remain as documented in
`CL-SPEC-0001`.
