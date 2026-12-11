# BLOCKERS / decisions needed

Last reviewed: 2026-12-11.

`CL-SPEC-0008 Billing and Entitlement` is complete for the MVP: one-time Stars
payment, 30-day entitlement, replay/amount/payer checks, refund recomputation,
self-hosted route absence and the admin Mini App panel are covered by tests and
evidence. Do not re-open it as a blocker; the open items below are operational
or explicitly deferred.

## Resolved blockers

- **B1 PostgreSQL**: implemented in `src/storage/pg.ts`; selected when
  `DATABASE_URL` is set. Compose runs `postgres:16-alpine`, `/health/ready`
  reports `postgres`, and the PG suite covers quota, jobs and refunds. Remaining
  gap: a true multi-process concurrent quota race test (below).
- **B2 Real Telegram**: production uses webhook mode plus `getChatMember` with
  bearer sessions; `setWebhook` succeeded and `pending_update_count=0`. Local
  tests still use fake headers by default. Webhook ingestion was smoke-tested in
  production on 2026-12-09: update `196538548` created an active Avito
  Publication. A short bare `avito.ru` message (`196538547`) produced no card
  because ingestion requires a full `https://` URL entity that normalizes to an
  allowed HTTPS URL; that is expected.
- **B3 Enrichment/SSRF**: generic SourceAdapter, SSRF-safe transport, DNS and
  redirect validation, size/time caps, enrichment jobs and `source_status`
  transitions are implemented and tested. No CAPTCHA/DDoS-Guard bypass exists.
- **B4 Source freshness**: 404/410, 403/429/timeout and unavailable-source
  handling are implemented through the enrichment worker and lifecycle tests.
- **B5 Board uniqueness/defaults**: multiple Boards may bind the same
  `(chat_id, topic_id)`; the old unique index is replaced by a non-unique source
  lookup and ingestion fans out per Board (CL-SPEC-0019). Defaults remain
  explicit in config; documented demo values are TTL 30 days, quota 5, access
  `members`, moderation `automatic`.
- **B6 Ozon/Wildberries metadata**: link-only adapters are implemented
  (CL-SPEC-0021). Ozon short links resolve one safe redirect and use the slug
  title; Wildberries uses a message hint or id fallback. Product pages and
  `card.wb.ru` are not fetched because they return anti-bot challenges, and
  prices remain null. Official seller APIs are a future option only with
  operator credentials.

## Open blockers (operational)

### O1 — Billing enforcement decision
Rate limiting is implemented for auth, import and per-host source fetches
(`AUTH_RATE_LIMIT`, `IMPORT_RATE_LIMIT`, `SOURCE_FETCH_RATE_LIMIT`; 429 +
`Retry-After`). CSRF is not applicable because sessions are bearer tokens, not
cookies. `BILLING_ENFORCE=0` remains intentional until the operator decides to
enable enforcement after the live smoke; this is an operational decision, not a
missing technical control.

### O2 — Live refund smoke
Refund recomputation and `scripts/billing-reconcile.ts` are implemented and
unit-tested, but no real Stars refund has been executed. Requires operator
approval and a real payment; do not run in automated tests.

### O3 — Multi-process quota race test
PostgreSQL uses a board-row lock and SQLite uses one connection. Unit tests cover
eviction, but no true multi-process race test has been run.

### O4 — Production Telegram auth/isolation coverage
Production Telegram auth is manually smoke-checked; Playwright e2e uses the local
SQLite API and fake auth. This is a coverage gap, not evidence of a production
failure.

## Deferred / out of MVP

- Recurring Stars subscriptions, cancellation and recurring refund mechanics.
- Member-facing payment prompt or automatic checkout.
- Administrator-editable rules copy and legal/appeal wording.
- Automatic hiding of existing cards when an allowlist domain is removed.
- Wildcard syntax in the allowlist; suffix matching already covers subdomains.
- Ozon/Wildberries price extraction through official seller APIs; those APIs cover
  only a seller's own catalog and need credentials.

## Open spec decisions

These are recorded questions, not implementation blockers:

| Spec | Open decision |
|---|---|
| `CL-SPEC-0003` | Membership-cache staleness window and `chat_member` invalidation test coverage. Session transport/lifetime is implemented as bearer TTL 1h; ADR wording still says "short-lived". |
| `CL-SPEC-0004` | Per-domain metadata is link-only; Ozon/WB prices need an official API/credentials. Text-only vacancies remain deferred. |
| `CL-SPEC-0005` | Supported Telegram Desktop export variants and author-identifier stability; browser-side Desktop parser is still pending. |
| `CL-SPEC-0006` | Exact per-template filter field set and pagination cursor/tie-break encoding. |
| `CL-SPEC-0007` | Eviction feedback to authors, delivery throttling and quiet hours. |
| `CL-SPEC-0008` | Recurring subscriptions/cancellation and the live refund smoke. |
| `CL-SPEC-0009` | ExportBundle migration policy, backup cadence, retention and restore-drill expectations. |
| `CL-SPEC-0010` | Administrator-editable rules text and legal/appeal wording. |
| `CL-SPEC-0011` | Removing a domain does not hide existing cards; wildcard syntax is not supported beyond suffix matching. |
