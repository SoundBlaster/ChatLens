# STATUS

Date: 2026-12-11
Mode: local default fake webhook + fake membership headers; production real Telegram (webhook + `getChatMember`)
Runtime: Node 22.23.5, strict TypeScript, Fastify 5.6.2
Storage: PostgreSQL (`pg`) when `DATABASE_URL` is set; SQLite (`node:sqlite`) fallback for zero-dependency local runs and tests
Dependencies pinned with `--save-exact`; `package-lock.json` present.

## Actual results (commands run)

| Command | Result |
|---|---|
| `npm install --save-exact ...` | ok, lockfile written |
| `npm run typecheck` (`tsc --noEmit`) | exit 0 |
| Telegram webhook mode | `TELEGRAM_MODE=webhook` validates HTTPS URL/secret, rejects missing config, and calls `setWebhook` with allowed updates; production now uses webhook, `setWebhook` smoke succeeded |
| `CL-SPEC-0002/0004/0007/0008` acceptance evidence | shape + semantic validation clean; 6/6, 12/12, 11/11 and 6/6 criteria; sidecars regenerated |
| billing unit/API/storage | `tests/domain.billing.test.ts` (5), `tests/billing.service.test.ts` (9), `tests/api.billing.test.ts` (6), SQLite/PG payment tests; wrong payer/amount, replay, expiry gating, invoice non-activation, self-hosted 404, refund recomputation |
| billing webhook wiring | `pre_checkout_query` answered and `successful_payment` recorded after signed payload/amount/payer checks; polling and webhook modes share the service |
| billing UI | admin-only status/invoice panel in the Mini App; `BILLING_ENFORCE=0` keeps access open for staged testing, `1` enables read-only/closed; screenshots checked at 234/312/375/768 |
| billing layout screenshots | `/tmp/chatlens-shots-billing3` at 234/312/375/768; panel, buttons and select controls fit, select text no longer clipped |
| quota eviction screenshots | `/tmp/chatlens-shots-quota` at 234/312/375/768; «Мои» shows 5 active cards plus an `evicted` badge for the oldest item, no horizontal overflow or clipped controls |
| `CL-SPEC-0010` acceptance evidence | shape + semantic validation clean; 4/4 criteria; `CL-SPEC-0010.scenarios.json` regenerated |
| `CL-SPEC-0011` acceptance evidence | shape + semantic validation clean; 4/4 criteria; `CL-SPEC-0011.scenarios.json` regenerated |
| rules page screenshots | `/tmp/chatlens-shots-rules` at 234/312/375/768; «Правила» shows board values (example.com, 30 days, 5 cards), no horizontal overflow or clipped text |
| allowlist panel screenshots | `/tmp/chatlens-shots-domains` at 234/312/375/768; admin textarea, save button and count badge remain usable with no horizontal overflow |
| `CL-SPEC-0012..0014` design-spec update | status `specified`, maturity 0.6; canonical YAML lint clean; scenario sidecars regenerated and SHA-256 matched (4/6/5 scenarios) |
| `npx playwright test` (`e2e/browser.e2e.ts`) | **9 passed**: both templates, unknown fields, cross-board isolation, clean catalog without old header/debug/admin panels, settings Administrator toggle persistence, card favorite add/open/remove, plain-language Rules with no cards, administrator allowlist save + Rules refresh, admin billing panel, fake `openInvoice` invoice launch, opt-in subscription save/reload/delete, no overflow at 234/312/375/768 |
| prod design feedback deploy (2026-12-10) | commit `8404241`; api/web rebuilt; `/health/ready` 200 `postgres`; data `1 board / 8 publications / 1 payment`; public assets `index-CjB4Rvh5.css` + `index-C0v3XYFc.js`; public URL 200 |
| prod favorites/tabbar deploy (2026-12-10) | commit `2c1e222`; api/web rebuilt; `/health/ready` 200 `postgres`; data `1 board / 8 publications / 1 payment`; public assets `index-CS1wSpGb.css` + `index-C-X8r7Z7.js`; public URL 200 |
| prod safe-area tabbar deploy (2026-12-10) | commit `b149b37`; api/web rebuilt; `/health/ready` 200 `postgres`; data `1 board / 8 publications / 1 payment`; public assets `index-BUbpElrM.css` + `index-BM7extgT.js`; public URL 200 |
| prod settings-sheet deploy (2026-12-10) | commit `6367ea2`; api/web rebuilt; `/health/ready` 200 `postgres`; data `1 board / 8 publications / 1 payment`; public assets `index-CYpb4gxb.css` + `index-BlkIlc4y.js`; public URL 200 |
| prod circular close deploy (2026-12-10) | commit `82a36e5`; 44px circular sheet close; api/web rebuilt; `/health/ready` 200 `postgres`; public assets `index-Ce3-SAaL.css` + `index-DiRxA-3w.js`; public URL 200 |
| prod centered close-icon deploy (2026-12-10) | commit `b3f6371`; SVG cross centered at `0/0` offset; api/web rebuilt; `/health/ready` 200 `postgres`; public assets `index-CQ9asBsC.css` + `index-B_d7q9Mm.js`; public URL 200 |
| spec canonicalization + evidence audit (2026-12-10) | 14/14 specs canonical, lint 0 issues; 14/14 sidecars match YAML SHA-256 and scenario IDs; fixed `CL-SPEC-0006` missing evidence/stale sidecar and `CL-SPEC-0013` criterion mismatch; semantic validation clean except the root `outputs` glob; atomicity gate still flags 9 nodes with >5 criteria |
| import evidence + partial-record guard (2026-12-10) | `src/services/import.ts` rejects partial/non-string records before reading; tests cover expired history quota/no notification and anonymous quarantine; `CL-SPEC-0005`/`CL-SPEC-0009` have evidence for every criterion (0009 keeps fresh-Compose and full Telegram smoke pending); lint 14/14, sidecars 14/14 |
| board-template spec gap (2026-12-10) | `CL-SPEC-0002` adds `CL-BOARD-004`, a 7th acceptance criterion and evidence; `tests/api.test.ts` creates both built-in templates and rejects an unsupported one; sidecar regenerated; blast radius is additive across `CL-SPEC-0001/0004/0006/0011` |
| future application-engine specs (2026-12-10) | created `CL-SPEC-0015..0018` as outlined specs from `chatlens.pdf`: universal entity schema, declarative application spec, multi-view projections, application packages; no runtime code changed |
| settings Administrator toggle (2026-12-10) | restored a visible «Администрирование» group in Settings; debug keeps only board/user; `CL-SPEC-0013` reconciled; e2e 9 passed; visual 234/312/375/768 with zero overflow and a 44px row |
| prod settings Administrator deploy (2026-12-10) | commit `7920184`; api/web rebuilt; `/health/ready` 200 `postgres`; data `1 board / 8 publications / 1 payment`; public assets `index-CQ9asBsC.css` + `index-DoijIGML.js`; bundled JS contains «Администрирование» |
| prod multi-board + picker deploy (2026-12-10) | commits `b6ddb82..f0fabba`; api/web rebuilt; `/health/ready` 200 `postgres`; data `1 board / 9 publications / 1 payment`; public assets `index-CC_PSNVl.css` + `index-CnEhS2XL.js`; public URL 200; unauthenticated discovery returns 401 |
| allowlist autocorrect off (2026-12-10) | domain textarea disables autocorrect, autocapitalization, autocomplete and spellcheck; `CL-SPEC-0011` and e2e updated; visual 234/312/375/768 with zero overflow |
| shared-source spec update (2026-12-10) | added `CL-SPEC-0019` (multi-Board source routing) and `CL-SPEC-0020` (Mini App board selection); reconciled `CL-SPEC-0001/0002/0003/0004/0006/0007/0008/0010/0011/0013`; YAML lint 20/20; sidecars 20/20; targeted graph next-move for 0019/0020 returns `refinement_ready` with no gate blockers |
| shared-source routing backend (2026-12-10) | `findBoardsByChat`, non-unique source lookup, per-Board ingestion fan-out, board-scoped edits/idempotency; `CL-SPEC-0002/0004/0019` evidence updated; unit **165 passed / 11 skipped**, PG **11 passed** on a throwaway database, e2e **9 passed**, build ok, spec lint **20/20** |
| board selection + picker (2026-12-10) | authenticated source discovery, access filtering, non-leaking direct Board errors, single-Board auto-open, multi-Board bottom-sheet picker, explicit deep-link precedence, board-scoped switch reset; unit **170 passed / 11 skipped**, e2e **14 passed**, server/web builds ok, spec lint **20/20**, sidecars **20/20**; fallback screenshots 234/312/375/768 showed 0 overflow and >=44px targets (Docker screenshot workflow unavailable: `/var/run/docker.sock` permission denied) |
| link-only Ozon/Wildberries adapters (2026-12-10) | `CL-SPEC-0021` implemented: one safe Ozon short-link redirect with slug title, URL-containing and generic-label hints replaced, Wildberries catalog-id fallback with no page/API fetch, generic Open Graph preserved; existing message title passed to adapters; unit **184 passed / 11 skipped**, e2e **14 passed**, server build ok, spec lint **21/21**, sidecars **21/21**; deployed in the next rows |
| prod link-only adapters deploy (2026-12-11) | commit `0f2a047`; api/web rebuilt; `/health/ready` 200 `postgres`; data `1 board / 9 publications / 1 payment`; public assets unchanged `index-CC_PSNVl.css` + `index-CnEhS2XL.js`; public URL 200; `api` healthy |
| prod title-hint fix deploy (2026-12-11) | commits `cd65ad9..835b7ab`; api/web rebuilt and recreated; the script's combined data check hit a transient SSH close, but manual `/health/ready` 200 `postgres`, data `1/11/1`, public URL 200 and `api` healthy were verified |
| live Ozon/WB link smoke (2026-12-11) | message 30 Ozon `/t/MCjcdcO` re-enriched to `Konstruktor keramicheskiy iz kirpichikov...` from the redirect slug, `unknown`, price null; message 31 Wildberries `/catalog/1031386046/` re-enriched to `Wildberries #1031386046`, `unknown`, no page/API request; both jobs `done` |
| rate limits + favorites race (2026-12-11) | fixed-window limits for auth (per user), import/import-bundle (per Board+user) and per-host source fetch; excess returns 429 + `Retry-After` (fetch maps to `unknown`), env-tunable, in-memory per process; favorites tab now ignores stale list responses after removal; unit **190 passed / 11 skipped**, e2e **14 passed**, server/web builds ok, spec lint **21/21**, sidecars **21/21**; deployed after top-up in the next rows |
| rate-limit deploy attempt (2026-12-11) | initially blocked: VPS `46.229.214.241` accepted TCP 22/443 but SSH closed before the banner and HTTPS returned `unexpected eof`; rsync retried 4/4 without syncing files |
| prod rate-limit deploy (2026-12-11) | after top-up and reboot, commit `3f8ce98` deployed; `api` healthy, `/health/ready` 200 `postgres`, data `1/11/1`, public assets `index-CC_PSNVl.css` + `index-D29hxbys.js`, public URL 200; container `dist` contains `AUTH_RATE_LIMIT`, `SOURCE_FETCH_RATE_LIMIT` and `rate_limited` |
| prod billing enforcement (2026-12-11) | `./scripts/set-prod-billing.sh enforce 1`; `BILLING_ENABLED=1`, price 1 Star, `BILLING_ENFORCE=1`; api healthy, `/health/ready` 200 `postgres`, public URL 200; board `c9544a05-…` remains entitled until `2027-01-08T20:20:50Z` |
| admin moderation queue (2026-12-11) | admin-only `GET /v1/boards/:id/moderation` lists pending, unexpired Publications; the Mini App shows a «На проверке» panel in «Мои» and approves from it; unit **191 passed / 11 skipped**, e2e **15 passed**, server/web builds ok, spec lint **21/21**, sidecars **21/21**; visual screenshots at 234/312/375/768 showed 0 overflow and no clipped link/admin controls; deployed in the next row |
| prod moderation deploy (2026-12-11) | commit `6c532f9`; api/web rebuilt; `/health/ready` 200 `postgres`, data `1/11/1`, public assets `index-CG0wyr34.css` + `index-B8loTRJ3.js`, public URL 200; container `dist` contains the `/moderation` route |
| `npm test` (`vitest run`) | 26 files (25 executed, 1 PG-gated), **191 passed**, 11 PG skipped |
| telegram connectivity | `api.telegram.org` reachable from host and from the `chatlens` container (HTTP 200) after system VPN |
| real Telegram polling smoke | bot `@ChatBoardsBot`; group `ChatBoards Group` (`-1005766606506`); `getMe` ok, update `196538520` ingested as active `https://hh.ru/vacancy/123` and shown in the catalog |
| server deploy (Timeweb `46.229.214.241`) | `chatlens-prod` db/api/web healthy on PostgreSQL; board `c9544a05-…`; server polling ingested real `https://hh.ru/vacancy/1234`; bearer session + `getChatMember` → 200, no auth → 401 (`TELEGRAM_FAKE_AUTH=0`) |
| live Stars smoke (2026-12-09) | real admin invoice at 1 XTR paid in Telegram; exactly 1 Payment recorded (1 XTR), board `c9544a05-…` active until `2027-01-08T20:20:50Z`; log `billing payment recorded`; no rejection; entitlement active with `BILLING_ENFORCE=0` |
| prod Telegram webhook switch (2026-12-09) | polling had 38 `fetch failed` errors/hour; `pre_checkout_query` was missed and a 1-Star invoice closed unpaid. `TELEGRAM_MODE=webhook`, `TELEGRAM_WEBHOOK_URL=https://chatlens.specgraph.tech/v1/telegram/webhook/default`; setWebhook succeeded, `getWebhookInfo` pending 0; membership reads now retry once on transient Telegram errors |
| prod billing deploy (2026-12-09) | `./scripts/deploy-prod.sh` synced code and rebuilt api/web with `docker-compose.prod.yml`; existing PostgreSQL volume intact (1 board, 7 publications); `BILLING_ENABLED=1`, price **1 Star**, `BILLING_ENFORCE=0`; `/health/ready` 200 postgres; unauthenticated billing route 403 (registered) |
| live webhook ingestion smoke (2026-12-09) | update `196538548` / message 21 created active `https://m.avito.ru/...` Publication; update `196538547` / message 20 (bare `avito.ru`, not a full HTTPS URL) produced no card, as expected |
| prod allowlist deploy (2026-12-09) | commit `f8eeb74`; api/web rebuilt, `/health/ready` 200 postgres, data `1/7/1`; public URL 200 after one transient TLS EOF; unauthenticated `PUT /allowed-domains` 403; screenshots `/tmp/chatlens-shots-domains-prod` at 234/312/375/768 |
| public HTTPS | permanent `https://chatlens.specgraph.tech/` on 443 via the platform Caddy ingress: valid Let's Encrypt cert, `managed.specgraph.tech` still healthy. Ingress config patched with backups `/srv/0al/platform/deploy/hosted-managed/Caddyfile.bak.*` and `docker-compose.hosted-managed-production.example.yml.bak.*` |
| hosting | Timeweb VPS in Russia (`46.229.214.241`). Mini App loads directly and via a USA VPN exit; some VPN exit countries block/do not resolve Russian IPs (not a server issue). Let's Encrypt cert copied into the ingress and synced daily by `/usr/local/bin/chatlens-cert-sync.sh` (cron `/etc/cron.d/chatlens-cert`). |
| Mini App (Telegram iOS) | menu button and catalog work; `POST /v1/auth/telegram` 200, `listings` 200; fixed the pre-auth 401 race. Menu button now `https://chatlens.specgraph.tech/?board=…` |
| `npm run build:web` (`web`: tsc + vite build) | success (`web/dist`) |
| layout screenshots (headless Chromium in Docker) | 234/312/375px checked; fixed narrow-viewport overflow (grid, tabs, stacked controls) and long-URL badge clipping |
| subscription UI screenshots (product + vacancy) | 234/312/375/768 checked; tab «Подписки», typed filters, opt-in toggle, saved state and delete button; no horizontal overflow or clipped controls |
| subscription filter recheck | live enrichment jobs re-evaluate filters after metadata merge; import enrichment sets `notifySubscriptions=false` |
| enrichment transport fix + live push | fixed Node `{all:true}` lookup in SSRF transport; `spb.hh.ru` fetched, salary 100000–140000 extracted, matching notification job sent (`done`); membership `null` now retries; bot delivery observed |
| real notification smoke | operator confirmed bot delivery, including a title with quotes, after making room in the per-author quota (before automatic eviction). End-to-end: ingest → enrich → post-enrichment filter → notification worker → `sendMessage` |
| JSON-LD HTML entities | `src/sources/metadata.ts` now decodes entities in JSON-LD strings (`&quot;`, `&amp;`); regression test added; prod publication title repaired in place |
| prod subscription UI deploy | commits `3fb9f73` (UI) + `9b11673` (filter recheck); `api` + `web` rebuilt/recreated, healthy; notification worker running; prod screenshots 234/312/375/768 show the tab and panel (401 without Telegram initData is expected in headless Chromium) |
| `npm run build` (`tsup`) | success, `dist/server-entry.js` |
| `TEST_DATABASE_URL=... npm run test:pg` | 11 tests passed against a real `postgres:16-alpine` container |
| built-server smoke on `:3011` (SQLite) | board 201, webhook 200 (`inserted:1`), listings 200 (1 item, no `authorKey`/`messageId` leaked) |
| `docker compose up -d --build` | **verified**: `db` (postgres:16-alpine) healthy + `chatlens-local-chatlens-1` `Up (healthy)`; `/health/ready` → `engine: postgres`; smoke: board 201, webhook `inserted:1`, listings 1, export `bundle_schema_version:1`, import-bundle `imported:1` then `imported:0/skipped:1`; DB rows `boards=2, publications=2, board_configs=2` |

Test breakdown: 191 default SQLite/unit/API tests across 26 executed files; plus
`storage.pg` 11 gated by `TEST_DATABASE_URL` (skipped by default; 11 passed
against the local `postgres:16-alpine`). Playwright browser e2e is 15 passed.

No linter is configured yet; `tsc --noEmit` is the static gate. Commits
`7efa1aa`, `3fb9f73`, `9b11673`, `f5539c3`, `ce590b9` and `13719c0` contain the
SSRF/filter/membership fixes, subscription UI, JSON-LD/e2e and webhook mode. The
committed slice `c5cc592`/`693c8ee` adds Stars billing/entitlement and automatic
live quota eviction; deployed to prod with `BILLING_ENABLED=1`, price 1 Star and
`BILLING_ENFORCE=0`. Live 1-Star payment smoke passed on 2026-12-09. Commit
`8404241` applies the design feedback pass and syncs `CL-SPEC-0012..0014`;
production was redeployed from it on 2026-12-10. Commit `2c1e222` adds card
favorites and the lower tab bar and was deployed on 2026-12-10. Commit `b149b37`
adds physical/content safe-area handling to the tab bar and was deployed on
2026-12-10. Commit `6367ea2` makes the settings sheet a flush iPhone bottom sheet
and was deployed on 2026-12-10. Commit `82a36e5` turns its close control into a
44px circle and was deployed on 2026-12-10. Commit `b3f6371` replaces the text
cross with an optically centered SVG icon and was deployed on 2026-12-10.

## Implemented (maps to specs)

- `CL-SPEC-0002 Board/config`: strict config validation (unknown fields,
  invalid domain, TTL<=0, quota<1 rejected), versioned board creation and
  `PATCH /v1/boards/:id` with `expectedVersion` (409 on stale), immutable
  `board_configs` history.
- `CL-SPEC-0003 Access/identity`: optional `TELEGRAM_MODE=webhook` registration
  (`setWebhook`, explicit HTTPS URL/secret, allowed updates) with the existing
  secret-validated webhook route; polling remains available.
- `CL-SPEC-0003 Access/identity`: fixed-window rate limits for auth, import and
  source fetch (`429` + `Retry-After`; per-host fetch exhaustion maps to
  `unknown`), plus initData HMAC + constant-time compare, stale
  (`>300s`) and forged rejection; bearer session issuance (HMAC token, TTL 1h)
  from `/v1/auth/telegram`; member gate via `getChatMember` (cache 60s) and admin
  gate via uncached read when `TELEGRAM_FAKE_AUTH=0`; local fake headers remain
  the default; board-scoped reads; no identity leak in catalog output.
- `CL-SPEC-0004 Ingestion`: UTF-16 URL entity extraction (text, text_link,
  caption_entities), HTTPS normalization (tracking stripped, semantic query
  kept, credentials/nonstandard ports rejected, domain allowlist), transactional
  upsert, duplicate suppression, edit reconciliation, per-author quota with live
  eviction of the oldest active/pending Publications, TTL, unknown-author
  quarantine.
- `CL-SPEC-0021 Source adapters`: Ozon link-only title extraction and one-hop
  short-link resolution; Wildberries catalog-id fallback without anti-bot page
  or catalog API requests; generic Open Graph/JSON-LD for other hosts.
- `CL-SPEC-0005 Backfill`: local import service with counters
  (read/skipped/link/duplicate/expired/published/errors), idempotent repeats,
  expired history not published and not charged to quota.
- `CL-SPEC-0006 Catalog`: administrator moderation queue for pending
  Publications, approve-to-catalog and a «На проверке» panel; canonical-URL dedupe (newest active occurrence),
  visibility filter (active, not expired, source not unavailable), keyset
  pagination, q search, favorites, mine, admin hide/approve.
- `CL-SPEC-0009 Portability`: admin `GET /v1/boards/:id/export` returns a
  versioned bundle (`bundle_schema_version: 1`) with board config and
  publications, excluding the board secret; `POST /v1/boards/:id/import-bundle`
  imports it idempotently (synthetic deterministic message ids) into another
  board.
- `CL-SPEC-0008 Billing`: `GET /v1/boards/:id/billing` and
  `POST /v1/boards/:id/billing/invoice` (cloud only, Administrator);
  HMAC-signed 128-byte XTR payload bound to Board/payer/amount; pre-checkout
  validation; `successful_payment` verification and unique charge id; one-time
  30-day entitlement with reported subscription expiration when available;
  expired Board read-only for Administrators/closed to Members; self-hosted
  routes absent; refund reconciliation CLI.
- Board uniqueness: one Board per `(chat_id, topic_id)` enforced by a unique
  index on both stores; a duplicate returns 409.
- Typed catalog filters per template (product: category/condition/location/
  currency/price range; vacancy: company/location/currency/seniority/remote/
  salary range) with 422 on invalid or template-incompatible filters.
- Admin `POST /v1/boards/:id/blocks` blocks an author; later occurrences are
  dropped by ingestion.
- Mini App (`web/`, React 19 + Vite): dev auth (Telegram initData when present,
  otherwise header user id + admin toggle), catalog with search and typed
  filters, pagination, favorites, mine, admin hide/approve. `npm run dev:web`
  serves it on `:5174` with a proxy to the API.
- Enrichment: generic `SourceAdapter` (Open Graph + JSON-LD → template Entity),
  SSRF-safe fetch (HTTPS allowlist, DNS + every redirect validated, private/
  loopback/link-local/reserved ranges rejected, 3 redirects / 10s / 1 MiB, no
  cookies), `jobs` queue with lease (`FOR UPDATE SKIP LOCKED` in PostgreSQL,
  transaction lease in SQLite), worker loop, enqueue on live ingest and import.
  JSON-LD strings are HTML-entity decoded before normalization (`&quot;` → `"`).
  Enabled on the server (`ENRICHMENT_WORKER=1`). Real `hh.ru` pages now enrich
  (salary/company/location via OG/JSON-LD); intermittent DDoS-Guard 403/timeouts
  still map to `unknown`, with no bypass.
- `CL-SPEC-0007 Subscriptions/notifications`: saved typed filter per
  Member+Board, explicit `enabled` opt-in (`GET/POST/DELETE
  /v1/boards/:id/subscriptions`), outbox in `jobs` with dedupe
  `notify:<subscription>:<publication>`, notification worker rechecks the
  subscription, visibility/expiry/source status and uncached `getChatMember`
  before `sendMessage`; a null membership result retries, explicit non-member
  statuses skip; retry/backoff and `skipped` state. Live ingestion
  notifies only on first active visibility; history import/backfill produces no
  notification; live filters are rechecked after enrichment, history import never
  notifies. Mini App saves/opt-in/reload/delete is covered by browser e2e. Spec
  now has 11 evidence-backed acceptance criteria, 8 BDD scenarios and documented
  eviction/bot-start/metadata limits. Tests: `tests/domain.subscriptions.test.ts`,
  `tests/worker.notifications.test.ts`, `e2e/browser.e2e.ts`, storage/API additions.
- `CL-SPEC-0007 UI`: Mini App tab «Подписки» with per-template typed filters,
  explicit opt-in toggle, save/delete, saved/inactive status and bot-start hint;
  `?tab=subscriptions` deep link. Subscription JSON uses the same snake_case
  filter keys as catalog queries. Screenshots checked at 234/312/375/768 for
  product and vacancy boards, including a saved subscription.
- `CL-SPEC-0010 Rules page`: read-only Mini App tab «Правила» at
  `?tab=rules`. Plain-Russian explanations cover adding a link, allowed sites,
  card lifetime, per-author limit, audience, review, Administrator-paid billing
  and privacy/removal caveats; values come from `GET /v1/boards/:id`
  (`allowed_domains`, `ttl_seconds`, `max_active_per_author`, `moderation`,
  `access`). The tab does not load listings. Browser e2e asserts the content,
  board values and zero cards; screenshots checked at 234/312/375/768.
- `CL-SPEC-0011 Allowlist settings`: administrator-only «Белый список ссылок»
  panel in the Mini App; `PUT /v1/boards/:id/allowed-domains` requires
  `expectedVersion`, validates the merged config and preserves name, access,
  template, TTL, quota and moderation. Pasted `https://...` URLs are reduced to
  hostnames; subdomains continue to match by suffix. Saving updates the Rules
  tab immediately. API tests cover 200, 403, 409 and 422; browser e2e covers save
  and refresh; screenshots checked at 234/312/375/768.
- `CL-SPEC-0012..0014 Design system specs`: updated from `outlined` to
  `specified` (maturity 0.6) and reconciled with the feedback pass. They now
  cover semantic tokens and Telegram-driven theme resolution, the bottom-only
  in-app chrome with native Telegram Settings, the search/filter/card component
  contract, tab-local administrator controls and the responsive/accessibility
  contract (234/312/375/768, safe-area nav, full-viewport themes, 16px inputs,
  contrast, focus, touch targets, reduced motion). Evidence points at the current
  `web/src/App.tsx`, `web/src/styles.css` and Playwright checks. YAML is
  canonical, `inspect_yaml` reports no issues and the regenerated scenario
  sidecars match the node SHA-256 hashes.
- Spec verification and canonicalization (2026-12-10): ran the official
  `spec_yaml_format.py`/`spec_yaml_lint.py` tools over all 14 nodes. Eleven nodes
  were reformatted (parse-identical YAML), all 14 now lint clean, and every
  `*.scenarios.json` was regenerated from the canonical bytes; all node and
  source SHA-256 values match and scenario IDs match the YAML. `CL-SPEC-0006`
  gained the two missing acceptance-evidence entries, `CL-SPEC-0013` gained the
  missing sheet sentence in its criterion, and `tests/storage.test.ts` now proves
  a manual hide survives edit reconciliation and duplicate ingestion. Commands:
  `npm run typecheck`, `npm test` (**156 passed / 11 skipped**),
  `npx playwright test` (**8 passed**), spec lint (**14/14 passed**).
- Shared-source routing backend (2026-12-10): implemented `CL-SPEC-0019` in
  the API/storage/ingestion slice. The unique `boards_chat_topic` index is
  replaced by `boards_source_lookup`; `findBoardsByChat` returns every Board
  bound to a chat/topic. `processUpdate` normalizes links once, filters them
  through each Board's `allowed_domains`, and writes/enriches/notifies per
  Board with board-scoped idempotency and edit reconciliation. Added coverage
  for mixed links, repeated delivery, edits, unmatched events and overlapping
  allowlists. `docs/OPERATIONS.md` and `TRACEABILITY.md` now describe multiple
  Boards per source. The Mini App picker was implemented in the next slice (`CL-SPEC-0020`).
  Commands: `npm run typecheck`, `npm test` (**165 passed / 11 skipped**),
  `npx vitest run tests/storage.pg.test.ts` on a throwaway PG database
  (**11 passed**), `npm run build`, `npx playwright test` (**9 passed**), YAML
  lint (**20/20 passed**), sidecars (**20/20 SHA-256 matched**).
- Board selection (2026-12-10): implemented `CL-SPEC-0020`. The API now
  serves authenticated `GET /v1/boards?chat_id=...&topic_id=...`, filters the
  bound Boards through membership/billing access, and returns only id, name and
  Template. `GET /v1/boards/:id` now also checks access and returns the same
  non-leaking `404` for unknown or inaccessible Boards. The Mini App resolves a
  source from `?chat_id`/`?topic_id`, `tgWebAppStartParam`, Telegram `chat`
  metadata, or the last stored source; one accessible Board opens directly,
  while several show a bottom-sheet picker with the last Board highlighted.
  Explicit `?board` links still win. Choosing a Board persists its id, reloads
  its catalog/favorites/subscriptions/rules and resets search, filters,
  pagination, favorites view, subscription draft, billing and administrator
  state. A settings-sheet switcher reopens the picker when several Boards were
  discovered. Commands: `npm test` (**170 passed / 11 skipped**),
  `npx playwright test` (**14 passed**), `npm run build`, `npm run build:web`,
  YAML lint (**20/20 passed**), sidecars (**20/20 SHA-256 matched**).
  Discovery currently needs a source context from the launch URL, start param,
  Telegram chat metadata, or stored source; the bot does not generate per-source
  links yet. Docker screenshots could not run because
  `/var/run/docker.sock` is permission-denied; fallback Playwright Chromium
  screenshots at 234/312/375/768 were captured and inspected (no horizontal
  overflow; picker buttons >=44px).
- Link-only source adapters (2026-12-10): implemented `CL-SPEC-0021`. Ozon
  product URLs derive a title from the slug without network access; Ozon `/t/`
  short links make exactly one allowlisted `safeFetch` request with
  `followRedirects=false` and parse only the redirect target. Wildberries
  catalog URLs make no page or `card.wb.ru` request and fall back to the message
  title or `Wildberries id <id>`. Bare URL title hints are replaced, blocked or
  timed-out sources stay `unknown`, 404/410 sources are `unavailable`, and other
  hosts keep the generic Open Graph/JSON-LD adapter. The worker now passes the
  existing entity into adapters. URL-containing hints and generic `Ozon`/`Wb`
  labels are replaced; a normal message title is kept. Commands:
  `npm run typecheck`, `npm test` (**184 passed / 11 skipped**),
  `npx playwright test` (**14 passed**),
  `npm run build`, YAML lint (**21/21 passed**), sidecars
  (**21/21 SHA-256 matched**). Deployed to production on 2026-12-11
  (`0f2a047`, `cd65ad9`, `835b7ab`); live Ozon and Wildberries links re-enriched
  to the slug title and `Wildberries #1031386046` respectively.
- Shared-source specs (2026-12-10): added `CL-SPEC-0019` for explicit
  `SourceBinding` records, one source feeding several Boards, per-Board
  allowlist routing, idempotent fan-out, board-scoped edits and unmatched-event
  observability. Added `CL-SPEC-0020` for authenticated Board discovery, a
  multi-Board picker, explicit `?board=` precedence, switch isolation and
  narrow-viewport coverage. The ontology (`CL-SPEC-0001`) now names
  `SourceBinding` and `INV-ROUTING`; `CL-SPEC-0002/0004` remove the old
  one-Board-per-chat assumption; `CL-SPEC-0013` defers multi-Board selection to
  `CL-SPEC-0020`. Runtime code and tests were added in the following slices.
  Commands: SpecGraph format on 12 nodes, YAML lint (**20/20 passed**), scenario
  sidecars regenerated and verified (**20/20 SHA-256 matched**), and targeted
  `next-move` for `CL-SPEC-0019`/`CL-SPEC-0020` (**refinement_ready**, no
  blockers).
- Allowlist autocorrect off (2026-12-10): the «Домены для ссылок» textarea now
  sets `autoCorrect="off"`, `autoCapitalize="none"`, `autoComplete="off"` and
  `spellCheck={false}`, so iOS/Telegram does not rewrite hostnames. The browser
  e2e asserts all four attributes, and `CL-SPEC-0011` records the behavior.
  Visual checks at 234/312/375/768: zero horizontal overflow and the textarea
  stays usable; screenshots `/tmp/chatlens-fix-shots/domains-autocorrect-off-*.png`.
  Commands: `npm run typecheck`, `npm test` (**159 passed / 11 skipped**),
  `npm run build:web`, `npx playwright test` (**9 passed**), spec lint
  (**18/18 passed**).
- Multi-board + picker production deploy (2026-12-10): commits
  `b6ddb82..f0fabba` deployed with `./scripts/deploy-prod.sh`; API/web rebuilt,
  `/health/ready` returned `200 postgres`, data stayed `1 board / 9
  publications / 1 payment`, public URL 200, and unauthenticated
  `GET /v1/boards?chat_id=...` returned 401. `ChatBoards.zip` was held outside
  the rsync during deploy.
- Settings Administrator production deploy (2026-12-10): commit `7920184`
  rebuilt api/web and recreated the production containers. `/health/ready`
  returned 200 `postgres`, data remained `1 board / 8 publications / 1 payment`,
  and public assets are `index-CQ9asBsC.css` + `index-DoijIGML.js`; the bundled
  JS contains the «Администрирование» group.
- Settings Administrator toggle (2026-12-10): the settings sheet now has a
  visible «Администрирование» group with an «Администратор» checkbox; the board
  and user fields remain behind `?debug=1`. The toggle writes `chatlens.admin`
  and enables the billing/allowlist panels on their owning tabs. `CL-SPEC-0013`
  criterion and evidence now cover the toggle. Visual checks at 234/312/375/768:
  zero horizontal overflow, 44px toggle row and 20px checkbox; screenshots
  `/tmp/chatlens-fix-shots/settings-admin-*.png`. Commands: `npm run typecheck`,
  `npm test` (**159 passed / 11 skipped**), `npm run build:web`, `npx playwright
  test` (**9 passed**), spec lint (**18/18 passed**).
- Future application-engine specs (2026-12-10): added four outlined specs
  sourced from `chatlens.pdf` without touching runtime code. `CL-SPEC-0015`
  defines a universal `EntitySchema` and bounded field types; `CL-SPEC-0016`
  defines a versioned `ApplicationSpec`; `CL-SPEC-0017` defines multi-view
  projections; `CL-SPEC-0018` defines portable application packages. They refine
  `CL-SPEC-0001` and relate to the current Board, ingestion, catalog and
  portability specs. They are future scope, not part of the MVP.
- Board-template spec gap (2026-12-10): `CL-SPEC-0002` now states that a Board
  can be created with `product_v1` or `vacancy_v1`, persists the chosen template,
  and rejects an unsupported template. Added scenario `CL-BOARD-004` and the
  API test `creates boards for both built-in templates`. Spec blast radius:
  additive only; the parent `CL-SPEC-0001` and the template consumers
  `CL-SPEC-0004` (enrichment), `CL-SPEC-0006` (catalog/filters) and
  `CL-SPEC-0011` (template editing is out of Mini App scope) need no semantic
  rewrite. Commands: `npm run typecheck`, `npm test`
  (**159 passed / 11 skipped**), `npx playwright test` (**8 passed**), spec lint
  (**14/14 passed**).
- Import evidence and partial-record guard (2026-12-10): `src/services/import.ts`
  now treats missing `urls`, non-string URLs and invalid author fields as
  per-record errors instead of throwing, so a partial export returns counters
  and leaves the Board intact. `tests/api.test.ts` covers malformed plus partial
  records, expired history in a one-slot Board (no quota spend, no notification)
  and anonymous import as `pending`. `CL-SPEC-0005` and `CL-SPEC-0009` now have
  evidence entries for every acceptance criterion; `CL-SPEC-0009` marks the
  fresh-Compose PRD flow and full real-Telegram smoke as pending rather than
  passing. Commands: `npm run typecheck`, `npm test` (**158 passed / 11 skipped**),
  `npx playwright test` (**8 passed**), spec lint (**14/14 passed**).
- Mini App redesign: `web/src/App.tsx` and `web/src/styles.css` now use the
  prototype's visual language: light/dark semantic tokens, 440px Telegram column,
  sticky bottom navigation, compact search + filter panel, redesigned listing
  cards, panels, rules and empty/error/loading states. Existing tabs, admin
  billing/allowlist, subscriptions and API behavior are unchanged.
- Visual verification used Playwright Chromium because Docker screenshots could
  not run (the local user is not in the `docker` group). Checked 234/312/375/768:
  `scrollWidth` equals viewport width at every size, amount text stays on one
  line, bottom nav stays pinned and the last card clears it at scroll end; dark
  theme was checked at 312 in the viewport. Screenshots:
  `/tmp/chatlens-redesign-shots`. Tests: `npm run typecheck`, `npm test`
  (**155 passed / 11 skipped**), `npm run build:web`, `npx playwright test`
  (**7 passed**).
- Design feedback pass (2026-12-10): removed the custom header and visible theme
  toggle; native Telegram `SettingsButton` now opens an in-app settings sheet for
  auto/light/dark theme, and the app follows `themeChanged`. The old
  «Подключение» debug block is gone from normal screens and appears only with
  `?debug=1`; the board card and «Ссылки из вашего сообщества» subtitle are
  removed; catalog title is template-driven («Вакансии»/«Товары»); inputs are
  16px to avoid iOS zoom; search uses `type=search`, `inputMode=search` and
  `enterKeyHint=search`; search/filters have a 10px gap; bottom nav and settings
  sheet use Telegram safe-area insets; billing is only on «Мои», the
  link allowlist only on «Правила». Screenshots at 234/312/375/768:
  `/tmp/chatlens-fix-shots`; no horizontal overflow, filter gap 10px, search
  font 16px, dark theme resolved at 312, and the `?debug=1` settings sheet with
  debug fields was checked at 234. `npm run typecheck`, `npm test`
  (155 passed / 11 skipped), `npm run build:web`, `npx playwright test`
  (7 passed). `CL-SPEC-0012..0014` were then updated to `specified`, and their
  scenario sidecars were regenerated after canonical YAML formatting.
- Card favorite and tabbar safe-area pass (2026-12-10): every listing card has a
  44x44px bookmark control that toggles `PUT/DELETE /favorites/:listingId`, uses
  `aria-pressed` and fills the bookmark when active; the «Избранное» tab reflects
  the change immediately. The bottom navigation keeps a 24px base inset plus the
  larger of the Telegram physical and content safe-area insets, and respects the
  left/right physical insets. A simulated 34px bottom + 12px side inset produced
  58px bottom padding at 234/312/375 with zero overflow. Browser e2e now covers
  add, open «Избранное» and remove. `npm run typecheck`, `npm test` (155 passed /
  11 skipped), `npm run build:web`, `npx playwright test` (8 passed).
  `CL-SPEC-0013` includes the favorite control and a sixth component scenario;
  `CL-SPEC-0014` records the physical/content safe-area rule; sidecars were
  regenerated.
- Settings sheet iPhone-rounding pass (2026-12-10): on phones the sheet is now a
  flush bottom sheet with `24px 24px 0 0` corners, no bottom border, and
  physical/content safe-area padding; from 600px it floats with equal 20px
  corners. The close control is a 44px circle with a visible border, an
  optically centered SVG cross and an accessible name. At 390x844 the SVG center
  offset was `0/0`, with a simulated 34px bottom inset the sheet reached the
  viewport bottom with 50px bottom padding and zero overflow; 312 and 768 were
  also checked (`/tmp/chatlens-fix-shots/sheet-390.png`, `sheet-312.png`,
  `sheet-768.png`). Typecheck, tests (155 passed / 11 skipped), build and 8 e2e
  passed. `CL-SPEC-0013` records the bottom-sheet contract; its sidecar was
  regenerated.
- Browser e2e: `e2e/browser.e2e.ts` + `playwright.config.ts` starts a SQLite API
  and Vite, then verifies both templates, unknown-field suppression, cross-board
  isolation, clean catalog without old header/debug/admin panels, opt-in
  subscription save/reload/delete, card favorite add/open/remove and overflow at
  234/312/375/768 (8 tests).
- Telegram adapters: `TelegramApi` (`getMe`, `getUpdates`, `getChatMember`,
  `sendMessage`, `setWebhook`, `deleteWebhook`), `runPolling` (`getUpdates` loop with offset),
  `TelegramMembershipGateway` (60s read cache, uncached admin read, fail-closed);
  `TELEGRAM_FAKE_AUTH=1`) or real mode with bearer session + `getChatMember`
  (`TELEGRAM_FAKE_AUTH=0`); `channel_post`/`edited_channel_post` are accepted by
  ingestion. Tested with a fake HTTP transport and a fake membership checker.
- Storage: `Repository` interface with `PgRepository` (PostgreSQL schema,
  migrations on startup, `SELECT ... FOR UPDATE` board lock for quota and live
  eviction) and `SqliteRepository` fallback; factory picks PG when
  `DATABASE_URL` is set.
- Operations scripts: `scripts/deploy-prod.sh` always uses
  `docker-compose.prod.yml`, syncs with retries, verifies health and data counts;
  `scripts/set-prod-billing.sh` safely updates production billing keys, backs up
  `.env`, recreates only `api` and waits for health.
- Scaffold: health `/health/live` and `/health/ready` (reports `engine`),
  schema + indexes on both stores.

## API implemented

`GET /health/live`, `GET /health/ready`,
`POST /v1/auth/telegram`, `POST /v1/boards`, `GET /v1/boards/:id`, `PATCH /v1/boards/:id`,
`PUT /v1/boards/:id/allowed-domains`,
`GET /v1/boards/:id/billing`, `POST /v1/boards/:id/billing/invoice`,
`POST /v1/telegram/webhook/:instance`,
`POST /v1/boards/:id/import`,
`GET /v1/boards/:id/export`,
`POST /v1/boards/:id/import-bundle`,
`GET /v1/boards/:id/listings`,
`GET /v1/boards/:id/mine`,
`GET/PUT/DELETE /v1/boards/:id/favorites[/:listingId]`,
`GET/POST/DELETE /v1/boards/:id/subscriptions[/:subscriptionId]`,
`POST /v1/boards/:id/blocks`,
`POST /v1/boards/:id/listings/:listingId/hide|approve`.

## Priority

Done: real Telegram access (session + `getChatMember`), permanent HTTPS
`https://chatlens.specgraph.tech/`, enrichment worker with SSRF guard, cert sync,
subscriptions/outbox/bot delivery backend, Mini App «Подписки», «Правила» and
administrator allowlist UI, live webhook ingestion, Stars billing MVP.

`CL-SPEC-0008` is complete for the MVP (6/6 evidence). Production billing is
enabled at 1 Star with `BILLING_ENFORCE=1` since 2026-12-11; auth/import/fetch
rate limits are live, and the board is entitled until `2027-01-08T20:20:50Z`.

Next:
1. Billing enforcement is on and rate limiting is live; monitor 429s, entitlement
   expiry and the refund reconciliation path.
2. Run a live refund smoke only with operator approval.
3. Keep the 9 nodes above the 5-criterion atomicity gate as-is for now
   (operator decision, 2026-12-10); revisit only if graph tooling requires it.
   When Docker and operator approval are available, run a fresh Compose install
   plus the full real-Telegram acceptance smoke.
4. Recurring Stars subscriptions/cancellation remain out of MVP scope.

See `BLOCKERS.md` for the authoritative open-blocker list and `docs/OPERATIONS.md`
for operations.

## Open operational gaps

- Rate limiting is in-memory per API process; a multi-replica deployment needs a
  shared limiter. CSRF is not applicable while sessions stay bearer-only.
- A live Stars refund smoke has not been run; reconciliation code and tests exist.
- A true multi-process concurrent quota race test has not been run; Postgres uses
  a board-row lock, SQLite uses a single connection.
- Browser e2e covers the local SQLite API; production Telegram auth/isolation is
  smoke-checked manually.
- Real Telegram notification delivery is confirmed by the operator, including a
  quoted title; message exactly-once remains an API limitation.
- `CL-SPEC-0005` now has evidence for every criterion, but the Telegram Desktop
  browser parser is still pending; the current fixture is the batch-API record
  shape, not a desktop JSON file.
- `CL-SPEC-0009` now has evidence for every criterion, but the fresh-Compose PRD
  flow and the full real-Telegram acceptance smoke remain explicitly pending
  (Docker socket unavailable; no full smoke approval). Its self-hosted-start,
  export/import and idempotency criteria are evidenced.
- The semantic validator does not expand the root `CL-SPEC-0001` output glob
  `specs/nodes/*.yaml`; this is a tooling limitation, not a missing file.
- The atomicity gate flags `CL-SPEC-0002/0003/0004/0006/0007/0008/0012/0013/0014`
  for 6-12 acceptance criteria each. Operator decision on 2026-12-10: do not
  split them for now; revisit only if graph tooling requires it.

## Intentional product limits

- Billing UI is admin-only; there is no member-facing payment prompt.
- Recurring Stars subscriptions/cancellation are out of MVP scope.
- A removed allowlist domain does not hide already published cards; the next
  ingestion is filtered by the new list.
- Source metadata depends on the site (Open Graph/JSON-LD), and JSON-LD string
  entities are decoded during extraction; `hh.ru` normally enriches but
  DDoS-Guard can intermittently return 403/timeout (`unknown`), so a
  salary/company filter may not match every attempt.
- History import skips over-quota records; live ingestion evicts the oldest
  active/pending Publication and keeps the source Telegram message.

## Known limitations (carried from specs)

Bot API history/deletion limits, sendMessage exactly-once ambiguity, the need for
the Member to have started the bot before delivery, external site availability,
and recurring payment reconciliation remain as documented in `CL-SPEC-0001`
and `CL-SPEC-0008`.
