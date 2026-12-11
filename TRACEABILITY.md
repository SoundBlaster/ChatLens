# TRACEABILITY

Maps PRD functional requirements to the code and tests that currently exist.
This is a local, Telegram-free slice; "pending" means not implemented yet.

| FR | Status | Where |
|---|---|---|
| FR-01 Board connect | partial | real `getChatMember` admin path implemented behind `TELEGRAM_FAKE_AUTH=0`; default local fake-admin headers; direct Board links return a non-leaking not-found for non-members; `tests/api.session.test.ts` |
| FR-02 Configuration | yes (MVP) | `src/domain/config.ts`, `PATCH /v1/boards/:id` versioning, multiple Boards per chat/topic source via `findBoardsByChat`, authenticated source discovery with access filtering, both built-in templates (`product_v1`, `vacancy_v1`) accepted and persisted, administrator allowlist panel (`PUT /v1/boards/:id/allowed-domains`), `tests/domain.config.test.ts`, `tests/api.test.ts`, `e2e/browser.e2e.ts` |
| FR-03 Live ingestion | yes | `src/ingestion/*`, secret-validated webhook route, optional `TELEGRAM_MODE=webhook` registration, shared-source fan-out across bound Boards, `tests/ingestion.extract.test.ts`, `tests/ingestion.process.test.ts`, `tests/api.test.ts`, `tests/telegram.webhook.test.ts` |
| FR-04 Backfill | partial | `src/services/import.ts` validates full and partial records; `tests/api.test.ts` covers counters, malformed/partial exports, expired history not spending quota or notifying, and anonymous quarantine; browser parser pending |
| FR-05 Catalog / Rules UX | yes (API + Mini App) | listing SQL with typed filters (both stores), `web/` React Mini App, read-only «Правила» tab (`?tab=rules`) with board-specific values, `tests/storage.test.ts`, `tests/storage.pg.test.ts`, `tests/api.test.ts`, `e2e/browser.e2e.ts` (both templates, unknown fields, board isolation, rules text/config/no catalog cards, overflow) |
| FR-06 Limits/TTL | yes | `src/domain/lifecycle.ts`, live quota eviction in `sqlite.ts`/`pg.ts`, `tests/domain.lifecycle.test.ts`, `tests/storage.test.ts`, `tests/storage.pg.test.ts`, `tests/ingestion.process.test.ts` |
| FR-07 Anonymity | yes (catalog) | public listing projection in `src/api/app.ts`, `tests/api.test.ts` |
| FR-08 Subscriptions | yes (MVP) | backend/API/worker + Mini App «Подписки» tab: typed filters, explicit opt-in, outbox dedupe, membership recheck, no history notifications; `src/services/notify.ts`, `src/worker/notifications.ts`, `tests/worker.notifications.test.ts`, `tests/domain.subscriptions.test.ts`, `tests/api.test.ts`, `web/src/App.tsx`, `e2e/browser.e2e.ts` (save/reload/delete); real `sendMessage` delivery confirmed by operator, including a quoted title |
| FR-09 Moderation | yes (MVP) | hide/approve + block-author routes; administrator moderation queue (`GET /v1/boards/:id/moderation`) and pending section in «Мои»; `tests/api.test.ts`, `tests/storage.test.ts`, `e2e/browser.e2e.ts` |
| FR-10 Freshness | yes (MVP) | `src/sources/*`, generic Open Graph/JSON-LD adapter, link-only Ozon/Wildberries adapters, enrichment worker, `source_status` mapping and catalog exclusion; `tests/sources.domain.test.ts`, `tests/sources.ssrf.test.ts`, `tests/worker.enrichment.test.ts`, `tests/domain.lifecycle.test.ts` |
| FR-11 Cloud billing | yes (MVP; recurring out of scope) | `src/domain/billing.ts`, `src/services/billing.ts`, invoice/status routes, signed XTR payload, pre-checkout + successful_payment verification, entitlement gating, refund reconciliation CLI; `tests/domain.billing.test.ts`, `tests/billing.service.test.ts`, `tests/api.billing.test.ts`, `tests/storage.test.ts`, `tests/storage.pg.test.ts`; admin invoice/status panel in `web/src/App.tsx`, `e2e/browser.e2e.ts`; auth/import/fetch rate limits in `tests/api.rate-limit.test.ts` and `tests/sources.ssrf.test.ts`; enforcement is on in production since 2026-12-11 |
| FR-12 Self-hosted | yes (MVP) | Docker Compose + permanent HTTPS via platform ingress; Compose/health smoke in `STATUS.md`; billing routes are absent unless `BILLING_ENABLED=1` |
| FR-13 Portability | yes (local) | `GET /v1/boards/:id/export` versioned bundle (no secret) + `POST /v1/boards/:id/import-bundle` idempotent, `tests/api.test.ts` |
| FR-14 Personal publications | partial | same pipeline via fake webhook; bot/Mini App entry pending |

Scenario IDs from `specs/nodes/*.yaml` (`bdd_scenarios`) are the intended
verification targets; most are only partially covered by the tests above and are
not yet bound as evidence.

## Additional specs

- `CL-SPEC-0019` — Shared Source Multi-Board Routing: backend implemented
  (`findBoardsByChat`, fan-out, idempotent edits).
- `CL-SPEC-0020` — Mini App Board Selection: source discovery, picker, explicit
  deep-link precedence, persisted selection and board-scoped switching implemented.
- `CL-SPEC-0021` — Link-only Ozon/Wildberries adapters: Ozon short-link resolution
  and slug title, Wildberries id fallback, no anti-bot bypass; implemented.

## Future specs (not MVP)

These specs come from `chatlens.pdf` and are intentionally outlined; they do not
map to current FRs yet:

- `CL-SPEC-0015` — Universal Entity Schema and Field Types.
- `CL-SPEC-0016` — Declarative Application Specification.
- `CL-SPEC-0017` — Multi-view Projections.
- `CL-SPEC-0018` — Application Packages and Distribution.
