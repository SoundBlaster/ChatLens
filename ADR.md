# ADR-001 — Декларативные проекции Telegram-сообществ

Status: Proposed | Version: 0.1

## Контекст и решение
Telegram — источник событий, каталог — производная проекция, а не зеркало переписки. Исторический backfill и live ingestion используют один pipeline. Выбираем модульный монолит, PostgreSQL, TypeScript strict, Fastify, React/Vite, Docker Compose. Один код для cloud и self-hosted; разные серверные конфигурации. Без микросервисов, Redis, Kubernetes, обязательной LLM или блокчейна в MVP. Это предложенный стек, не ранее согласованное решение.

## Модули
`domain` — чистые типы, правила, переходы; `telegram` — webhook, initData, membership, payments; `ingestion` — нормализация и импорт; `sources` — адаптеры; `projection` — извлечение и lifecycle; `storage` — SQL и миграции; `api` — HTTP; `worker` — очередь и уведомления; `web` — Mini App. domain не импортирует инфраструктуру. API и worker используют общие сервисы. Очередь в PostgreSQL с lease и SKIP LOCKED.

## Модель данных
Все идентификаторы Telegram передаются как decimal string на API, в PostgreSQL bigint. Время UTC. UUID для внутренних ID.
- boards(id, chat_id, topic_id nullable, config_version, config jsonb, secret, created_at, billing_state)
- board_configs(board_id, version, config jsonb, created_at), unique(board_id,version)
- source_events(id, bot_instance_id, update_id, payload_min jsonb, state, received_at), unique(bot_instance_id,update_id)
- publications(id, board_id, chat_id, message_id, canonical_url, author_key nullable, source_date, expires_at, visibility, source_status, entity jsonb, schema_version, updated_at), unique(board_id,chat_id,message_id,canonical_url)
- subscriptions(id, board_id, telegram_user_id, filter jsonb, enabled)
- favorites(board_id, telegram_user_id, publication_id), unique(board_id,telegram_user_id,publication_id)
- jobs(id, kind, dedupe_key unique, payload jsonb, attempts, run_at, lease_until, state)
- payments(telegram_payment_charge_id unique, board_id, amount, currency, paid_at, expires_at)
- board_blocks(board_id, author_key), unique(board_id,author_key)

Foreign keys enforce board scope including favorites. Index board_id + visibility + source_date, expires_at, canonical_url, FTS. Public catalog deduplicates canonical URL within board, selecting newest visible active occurrence; provenance occurrences remain separate. Manual hide affects selected occurrence; board-wide URL ban is deferred. Author key = HMAC-SHA256(board_secret, telegram_user_id). Never return it publicly. Unknown author (anonymous admin/channel or missing export ID) is not attributed to a fabricated user; default quarantine for quota-controlled boards, admin can approve explicitly. User IDs for subscriptions are private operational data.

## Configuration contract
```yaml
schema_version: 1
name: Community Jobs
source:
  chat_id: '-1001234567890'
  topic_id: null
access: members
entity_schema: vacancy_v1
allowed_domains: [hh.ru]
publication:
  ttl_seconds: 2592000
  max_active_per_author: 5
  moderation: automatic
  anonymous: true
```
Validate config with strict schema; reject unknown fields, invalid domain, TTL <= 0, quota < 1. Templates are built-in versioned definitions of fields, filters and card layout. No executable code from config. Rule changes apply to future ingestion; explicit rebuild recalculates TTL and filters for existing records, preserving manual hides. Live ingestion evicts the oldest active/pending occurrences so the newest stay within quota; history import and quota reductions do not evict existing live records until the next live insert.

## Pipeline
1. Verify webhook secret, parse Telegram update, discard irrelevant chat/topic, extract URL entities including text_link and caption_entities. Telegram offsets are UTF-16; use JS string slicing. Persist minimal event and enqueue atomically.
2. Normalize HTTPS URL: lowercase host, remove fragment, strip only known tracking parameters, preserve semantic query; exact domain or explicitly allowed subdomain. Reject credentials and nonstandard ports. Never infer ownership of linked listing.
3. In a transaction lock board row, upsert occurrences, enforce per-author quota counting active and pending nonexpired occurrences, check blocklist. For a new active live occurrence over quota, evict the oldest active/pending occurrences (visibility `evicted`) and insert the new one; history import skips over-quota records instead of evicting live data. Existing occurrence does not consume another quota. Edits reconcile removed URLs and mark removed occurrences hidden; preserve manual hide. Historical import ordered by source date then message ID; expired entries do not consume quota. Duplicate URL in distinct messages is separate occurrence but one catalog card.
4. Enqueue enrichment. SourceAdapter returns normalized fields, evidence, status. Generic adapter uses permitted metadata (Open Graph/JSON-LD); no arbitrary browser automation. Untrusted content is data, never instructions. Optional future LLM extractor must return schema-validated JSON and null for unsupported values; no tools or secrets.
5. Update projection; notify only on first active visibility for live ingestion, not backfill or rebuild. Recheck membership and subscription before delivery. Telegram sendMessage has no end-to-end exactly-once guarantee: retry may duplicate after crash; record delivery state and document ambiguity.

Visibility: pending, active, hidden, rejected, expired. Source status: unknown, available, unavailable. Only active and not expired and source_status != unavailable is visible. Explicit 404/410 from permitted source can mark unavailable; 403/429/timeout = unknown, retry with backoff. Do not auto-reactivate manually hidden records. Telegram Bot API does not provide ordinary group message deletion events or full history; TTL and moderation are independent. Updates may be lost during long outages; report gaps rather than claiming complete synchronization.

## Security boundaries
Validate Telegram initData using official HMAC procedure and constant-time comparison; reject stale auth_date (>300s), exchange for short-lived session. Never trust initDataUnsafe, client chat ID or role. Check getChatMember for protected operations (fail closed on errors; cache at most 60s for read, no cache for admin writes). Invalidate on chat_member updates; verify bot administrator status. Private data never exposed through public endpoints. Deep link startapp is a locator, not credential. Webhook secret and bot token per instance. Rate limit import, auth and fetch. CSRF protection for cookie sessions, HTTPS only.
SSRF: allowlisted HTTPS hosts, validate every redirect and DNS resolution, reject private/loopback/link-local/reserved IPv4/IPv6, connect to validated address with correct TLS hostname, limit redirects 3, timeout 10s, response 1 MiB, no cookies or credentials. Disable external image proxy until same controls implemented. Do not fetch user-supplied arbitrary URLs from server outside this boundary.

## API contract
All protected endpoints use session; error envelope `{error:{code,message}}`. 401 unauthenticated, 403 unauthorized, 404 unknown resource, 409 conflict/quota, 422 invalid input, 503 dependency unavailable. Never leak other board existence to unauthorized callers.
- POST /v1/auth/telegram {initData} -> session
- POST /v1/boards {config} -> boardId (verified admin)
- GET /v1/boards/:id -> config public subset
- PATCH /v1/boards/:id {expectedVersion,config} -> version
- PUT /v1/boards/:id/allowed-domains {expectedVersion,allowed_domains} -> {version,allowed_domains} (admin; preserves other config)
- POST /v1/boards/:id/import {records:[{messageId,sourceDate,authorId?,urls[],titleHint?}]} -> jobId; max 500 records/request; validate source binding; import is admin-supplied, not independently authenticated history
- GET /v1/boards/:id/import/:jobId -> counters,state
- GET /v1/boards/:id/listings?q=&cursor=&limit=&filters= -> items,nextCursor; limit <=100, stable keyset (source_date,id), typed filter validation
- POST /v1/boards/:id/listings {url} -> publicationId (optional direct publication; synthetic message namespace must not collide with Telegram IDs)
- POST /v1/boards/:id/listings/:listingId/hide -> state (author or admin)
- POST /v1/boards/:id/listings/:listingId/approve -> state (admin)
- GET /v1/boards/:id/mine -> own occurrences
- GET/POST/DELETE /v1/boards/:id/subscriptions[/:subscriptionId]
- PUT/DELETE /v1/boards/:id/favorites/:listingId
- POST /v1/boards/:id/billing/invoice -> invoiceLink (cloud only)
- GET /v1/boards/:id/export -> versioned JSON (admin)
- POST /v1/telegram/webhook/:instance -> 200 after durable acceptance
- GET /health/live; GET /health/ready

## Billing
Use Stars XTR, server-generated invoice payload bound to board, payer and expected price. Validate pre_checkout_query within Telegram deadline; verify successful_payment fields; unique charge ID; use reported subscription expiration when available, otherwise verified one-time period. No activation from client invoice result. MVP can use one-time 30-day renewal; recurring Stars subscription is optional after real integration test. Refunds and cancellation must be reflected in entitlement; document operational reconciliation. Self-hosted mode has no billing routes enabled. Price is configuration, not a product decision.

## Alternatives
Bot-only history: impossible through standard Bot API. MTProto user session: deferred due to sensitive account access. Separate app per vertical: rejected due to duplication. Full event sourcing of chat: rejected for privacy. Blockchain: no MVP requirement. Federation: future read-only public feed with explicit opt-in and portable schema; no private board aggregation.

## References to verify before integration
https://core.telegram.org/bots/api#getchatmember
https://core.telegram.org/bots/api#setwebhook
https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
https://core.telegram.org/bots/payments-stars
https://core.telegram.org/method/messages.getHistory
https://core.telegram.org/api/export
