# Implementation contract for coding agents
Read PRD.md and ADR.md first. They are proposed specs; do not silently change scope. ADR governs technical choices, PRD governs behavior. If conflicting or missing security/payment semantics, stop that task and record question in BLOCKERS.md. Do not claim unrun tests passed. Do not fabricate Telegram API capabilities. Verify official docs before real integrations. No production credentials or live payments in tests.

## Execution rules
Implement one milestone at a time. For each: read only relevant requirements, add failing tests, implement minimal change, run typecheck/lint/tests, update STATUS.md with commands, outcomes, changed files and remaining gaps. Keep changes small; no unrelated refactoring. Commit only if explicitly authorized. Use fixtures and fake clock, fake Telegram gateway and fake HTTP transport. Pin dependencies and lockfile. Never disable security checks to make tests pass. Do not add LLM or scrape bypasses.

## Communication rule
Always end every response with a concrete proposed next step (one or two options,
with a recommendation) so the operator can steer.

## Milestones (ordered)
1. Scaffold: workspace, strict TS, migrations, Compose, health, CI. Gate: clean install/build/test and DB readiness.
2. Domain: schemas, URL normalization, TTL, quota, visibility, two templates. Gate: unit tests for unknown/null, duplicate URL, exact expiration boundary, invalid config.
3. Storage: constraints, transactional upsert and job leasing. Gate: concurrent quota test, duplicate event, tenant isolation, worker crash/reclaim.
4. Telegram auth and board setup: verified initData, membership gateway, webhook validation. Gate: forged/stale initData, outsider, revoked admin, wrong topic, duplicate update.
5. Ingestion: message entities, edit reconciliation, worker, source adapter. Gate: UTF-16 emoji offsets, text_link, caption, duplicate and edit tests; SSRF redirect and DNS tests; no network in unit tests.
6. Backfill: local JSON parser and batch API, import counters. Gate: supported fixture, malformed/partial export, unknown author, repeated import, old TTL, no notifications from history.
7. Catalog UI: cards, filters, pagination, favorites, mine, admin controls. Gate: browser test for both templates, no cross-board data, unknown fields rendered correctly.
8. Subscriptions: saved typed filters, opt-in bot delivery, outbox. Gate: membership revoked, duplicate event, no history notification, retry ambiguity documented.
9. Billing: Stars invoice, pre-checkout, successful_payment, entitlement, self-hosted bypass. Gate: wrong amount/payer, replay, expiry, refund reconciliation, no cloud bypass via client.
10. Export and operations: versioned export/import, backups, retention, deployment guide, end-to-end test. Gate: fresh Compose installation and complete PRD acceptance flow. Real Telegram smoke test requires operator credentials and explicit approval; mark pending if absent.

## UI layout verification (mandatory)
Any UI/markup change must be checked visually at narrow Telegram viewports before it is called done:
1. Run the API and `npm run dev:web` so `http://127.0.0.1:5174/?board=<id>` loads.
2. Capture screenshots with headless Chromium in Docker:
   `WIDTHS="234 312 375 768" web/scripts/screenshots.sh "http://127.0.0.1:5174/?board=<id>"`
   (output goes to `/tmp/chatlens-shots` or `SHOTS_DIR`).
3. Inspect the PNGs. Required: no horizontal overflow at 234/312; no clipped cards,
   badges, tabs or controls; inputs keep a usable height; checkbox and labels are
   not stretched.
Report which widths were checked in STATUS.md. Do not claim the layout is verified
without screenshots. If Docker is unavailable, say the visual check could not run.
If the dev server serves stale CSS (HMR miss), restart `npm run dev:web` before
capturing. Keep this screenshot workflow working when you touch the UI.

## Definition of done
Each FR mapped to test IDs in TRACEABILITY.md. No unresolved critical security issues; no unimplemented route advertised as working. Document any limitation, especially Telegram history, deletion sync, source availability, identity anonymity, payment reconciliation. STATUS.md lists actual test results, not intentions. UI changes record the layout widths checked. Keep future work separate from MVP.
