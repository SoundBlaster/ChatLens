# BLOCKERS / decisions needed

## B1 — PostgreSQL (RESOLVED)
PostgreSQL is implemented (`src/storage/pg.ts`) and selected when `DATABASE_URL`
is set; `docker-compose.yml` runs `postgres:16-alpine` with a healthcheck and the
app connects via `DATABASE_URL`. Verified: 6 integration tests passed against a
real Postgres container, and the compose stack reports `/health/ready`
`engine: "postgres"`. SQLite (`node:sqlite`) remains only as a zero-dependency
fallback for local runs and the default test suite.

Still open: a true multi-process concurrent quota race test. The Postgres path
uses `SELECT ... FOR UPDATE` on the board row; SKIP LOCKED job leasing is not
implemented yet.

## B2 — Real Telegram not wired (intentional for this session)
- Webhook secret is a single local env value, not a per-bot-instance Telegram
  secret; no `setWebhook` call is made.
- Membership and administrator checks use local headers (`x-telegram-user-id`,
  `x-fake-admin`) instead of `getChatMember`; cache/invalidation rules from ADR
  are not implemented.
- No network calls are made to Telegram; the user explicitly asked for no real
  Telegram binding.

## B3 — Enrichment and SSRF boundary not implemented
No `SourceAdapter` or external fetch yet, so SSRF controls (allowlist, redirect
and DNS validation, size/time caps) are specified but not exercised in code.
`source_status` therefore stays `unknown`.

## B4 — Source status / freshness transitions missing
No 404/410 → unavailable or 403/429/timeout → unknown handling yet; lifecycle
helpers exist but no adapter drives them.

## B5 — Open spec questions still open
- Board uniqueness: DECIDED — one Board per `(chat_id, topic_id)`, enforced by a
  unique index and a 409 on create.
- Default values: config stays explicit; the documented/demo defaults are TTL
  30 days, quota 5, access `members`, moderation `automatic`.
- Session lifetime and transport (cookie vs bearer): still open.
- ExportBundle schema version policy and backup cadence: still open.

These are recorded, not silently decided.
