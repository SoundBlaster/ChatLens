# TRACEABILITY

Maps PRD functional requirements to the code and tests that currently exist.
This is a local, Telegram-free slice; "pending" means not implemented yet.

| FR | Status | Where |
|---|---|---|
| FR-01 Board connect | partial | `POST /v1/boards` fake-admin gate; real `getChatMember` pending (B2) |
| FR-02 Configuration | yes (MVP) | `src/domain/config.ts`, `PATCH /v1/boards/:id` versioning, `tests/domain.config.test.ts`, `tests/api.test.ts` |
| FR-03 Live ingestion | yes | `src/ingestion/*`, `tests/ingestion.extract.test.ts`, `tests/ingestion.process.test.ts` |
| FR-04 Backfill | partial | `src/services/import.ts`, `tests/api.test.ts` (import); browser parser pending |
| FR-05 Catalog | yes | `src/storage/sqlite.ts` listCatalog, `tests/storage.test.ts`, `tests/api.test.ts` |
| FR-06 Limits/TTL | yes | `src/domain/lifecycle.ts`, quota in `sqlite.ts`, `tests/domain.lifecycle.test.ts`, `tests/storage.test.ts` |
| FR-07 Anonymity | yes (catalog) | public listing projection in `src/api/app.ts`, `tests/api.test.ts` |
| FR-08 Subscriptions | pending | not implemented |
| FR-09 Moderation | partial | hide/approve routes + tests; block-author API and pending workflow pending |
| FR-10 Freshness | partial | lifecycle visibility tested; source-status transitions pending (B3/B4) |
| FR-11 Cloud billing | pending | not implemented |
| FR-12 Self-hosted | partial | runs as a single Node service; Compose/HTTPS pending |
| FR-13 Portability | yes (local) | `GET /v1/boards/:id/export` versioned bundle (no secret) + `POST /v1/boards/:id/import-bundle` idempotent, `tests/api.test.ts` |
| FR-14 Personal publications | partial | same pipeline via fake webhook; bot/Mini App entry pending |

Scenario IDs from `specs/nodes/*.yaml` (`bdd_scenarios`) are the intended
verification targets; most are only partially covered by the tests above and are
not yet bound as evidence.
