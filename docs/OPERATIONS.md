# ChatLens — операционные нюансы (локальный стенд)

Актуально на 2026-12-09. Описывает, как реально работает текущий стенд, включая
известные шероховатости. Не является обещанием production-поведения.

## 1. Что сейчас запущено (пример)

| Компонент | Адрес | Примечание |
|---|---|---|
| `db` (postgres:16-alpine) | `127.0.0.1:5433` → 5432 | Docker volume `chatlens-pg` |
| ChatLens API (compose) | `:3000` | `/health/ready` → `engine: postgres` |
| Host-поллер Telegram | `:3001` | `TELEGRAM_MODE=polling`, пишет в тот же PG |
| Mini App (Vite dev) | `:5174` | прокси `/v1`,`/health` → `:3000` |
| Happ Plus proxy | `127.0.0.1:10808` SOCKS, `10809` HTTP | слушает только localhost |

## 2. Сеть и VPN (Happ Plus)

- Прямой доступ к `api.telegram.org` из Node/Docker нестабилен: маршрут через
  `happ-xray`/TUN периодически даёт timeout. Рабочий путь — **локальный HTTP-прокси**:
  ```
  NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:10809 HTTP_PROXY=http://127.0.0.1:10809
  ```
  (`undici` предупреждает `EnvHttpProxyAgent is experimental` — это нормально).
- SOCKS `10808` через `ALL_PROXY` не работает (`UND_ERR_CONNECT_TIMEOUT`).
- Прокси слушает `127.0.0.1` → **контейнер до него не достанет**; поэтому реальный
  Telegram-поллер запускается на хосте, а не в compose. Контейнерный egress к
  Telegram может работать через TUN, но нестабилен — на него не рассчитываем.
- `curl` на хосте не установлен; для проверок используйте `node`/`fetch`.

## 3. Telegram-интеграция

- Бот: `@ChatBoardsBot`; группа: `ChatBoards Group` (`chat_id -1005766606506`).
- **Бот-админ группы получает все сообщения**; `setprivacy=Disable` для админа не
  обязателен (нужен, если снять админку: `/setprivacy` → Disable → бот видит только
  команды/реплаи).
- Групповые сообщения с `from` → `active` (automatic moderation). Посты **канала**
  (`channel_post`) не имеют автора → сохраняются как `pending` (карантин), нужен
  `approve`.
- Polling на старте вызывает `deleteWebhook`. Offset хранится **только в памяти**:
  рестарт поллера → offset 0. Неподтверждённые апдейты могут прийти снова, но дубли
  отсекаются таблицей `source_events`.
- **Один потребитель `getUpdates`**: не запускайте второй поллер или ручной
  `getUpdates` с продвинутым offset одновременно.
- Семантика offset: `getUpdates` **без** offset не подтверждает апдейты; с
  `offset = update_id+1` — подтверждает (Telegram забывает их).
- **Порядок важен:** создайте доску под `chat_id` **до** запуска поллера. Если
  поллер обработает сообщение без доски, событие запишется и offset уйдёт —
  сообщение не попадёт в каталог.
- `allowed_updates`: `message`, `edited_message`, `channel_post`,
  `edited_channel_post`, `chat_member`, `pre_checkout_query`.
- Ограничения Bot API (не выдумывать): `getChatMember` для чужих пользователей
  гарантирован, только если бот администратор; перечислить участников канала
  нельзя — «доступ только участникам» для каналов ограничен.

### Webhook mode (опционально)

```
TELEGRAM_MODE=webhook
TELEGRAM_WEBHOOK_URL=https://chatlens.specgraph.tech/v1/telegram/webhook/default
TELEGRAM_WEBHOOK_SECRET=<случайный секрет>
```

- На старте API вызывает `setWebhook` с `allowed_updates`; URL обязан быть публичным
  HTTPS, секрет — задан явно (пустой секрет = ошибка старта).
- Polling и webhook взаимоисключающие: не запускайте оба для одного бота.
- Проверка регистрации: `getWebhookInfo` (не печатать токен/секрет в логи).
- Если `setWebhook` не удался, процесс завершается, чтобы не работать «молча».

## 4. Запуск / остановка поллера

```sh
# .env: TELEGRAM_BOT_TOKEN=..., TELEGRAM_MODE=polling
HTTPS_PROXY=http://127.0.0.1:10809 scripts/telegram-poll.sh

# остановить (поллер слушает :3001)
fuser -k 3001/tcp
```

- Скрипт: читает `.env`, пишет в PG на `127.0.0.1:5433` (порт compose `db`), поднимает
  собственный API на `:3001`.
- Логи в примере лежали в `/tmp/opencode/poller.log` (временный путь).
- Сообщения, пришедшие пока поллер остановлен, Telegram хранит ~24ч и отдаст после
  старта (offset 0), если они не были подтверждены.

## 5. Доступ и авторизация

- Локальный режим по умолчанию: заголовки `x-telegram-user-id` и `x-fake-admin: 1`
  (`TELEGRAM_FAKE_AUTH=1`).
- `/v1/auth/telegram` проверяет initData (HMAC, stale >300s) и при заданном
  `SESSION_SECRET` выдаёт **bearer-токен** (HMAC, TTL 1 час) + `expiresAt`.
- `TelegramMembershipGateway` (getChatMember) встроен в роуты: при
  `TELEGRAM_FAKE_AUTH=0` членство проверяется через `getStatus` (кэш 60с), админские
  операции — через `getStatusUncached` (fail-closed). При `TELEGRAM_FAKE_AUTH=1`
  используются заголовки, сеть к Telegram для доступа не требуется.
- `GET /v1/boards?chat_id=<id>&topic_id=<id>` — аутентифицированный discovery:
  возвращает только доступные вызывающему доски в виде `id/name/entity_schema`,
  без chat id, секретов и счётчиков. `GET /v1/boards/:id` тоже проверяет доступ;
  неизвестная и недоступная доска дают одинаковый `404`, чтобы не раскрывать факт
  существования.
- `SESSION_SECRET` по умолчанию `local-dev-session-secret` — для чего-то кроме
  локали задать свой.
- Чтобы включить реальный доступ: `TELEGRAM_FAKE_AUTH=0` + `SESSION_SECRET`, клиент
  получает токен из initData и шлёт `Authorization: Bearer …`. Для Mini App всё равно
  нужен публичный HTTPS URL (см. §9).
- Rate limits (in-memory, на процесс): auth — `AUTH_RATE_LIMIT=20` за
  `AUTH_RATE_WINDOW_SECONDS=60` на Telegram user; import/import-bundle —
  `IMPORT_RATE_LIMIT=5` за `IMPORT_RATE_WINDOW_SECONDS=60` на Board+user; source
  fetch — `SOURCE_FETCH_RATE_LIMIT=60` за `SOURCE_FETCH_RATE_WINDOW_SECONDS=60` на
  host. Превышение → `429 rate_limited` + `Retry-After`; fetch → `unknown`.
  Перезапуск сбрасывает счётчики; при нескольких API-репликах нужен общий store.
- CSRF не применяется: сессия — `Authorization: Bearer` из localStorage, cookie
  сессий нет. Если появятся cookie-сессии, добавить CSRF-токен и SameSite.

## 6. Поведение данных

- Enrichment выполняется фоновым worker'ом (`ENRICHMENT_WORKER=1`): SourceAdapter
  тянет Open Graph/JSON‑LD с разрешённых доменов через SSRF‑safe fetch и
  обновляет `entity`/`source_status`. `hh.ru` страницы обычно обогащаются
  (зарплата/компания/локация из OG/JSON‑LD); DDoS‑Guard иногда отдаёт 403/timeout
  → `unknown`, без обхода; тогда остаётся заголовок из message text.
- Ozon/Wildberries — link-only до официального API: Ozon `/t/` short-link
  разворачивается одним безопасным 301-запросом без следования на product page;
  title берётся из slug, цена/валюта/category = null. Wildberries `/catalog/<id>/`
  распознаётся по id, страница и `card.wb.ru` не запрашиваются (498/403);
  title — из текста сообщения или `Wildberries id <id>`. Product page Ozon
  (`?__rr=N`) и WB antibot не обходятся.
- `source_status`: 200 → available, 404/410 → unavailable, 403/429/timeout/5xx →
  unknown; unavailable скрывается в каталоге.
- Подписки: хранится typed filter + `enabled` (явный opt-in через API; сохранение
  фильтра без `enabled=true` ничего не отправляет). Outbox — `jobs` c
  `kind=notification` и dedupe `notify:<subscription>:<publication>`. Worker
  (`ENRICHMENT_WORKER=1` + bot token) перепроверяет подписку, видимость/срок/
  source_status и membership (uncached `getChatMember`) прямо перед `sendMessage`.
  `null` от membership (сетевой сбой) → retry, явный non-member статус → skip.
- Уведомления только на первое `active` у live ingestion; import/backfill/rebuild
  не уведомляют; для live фильтры перепроверяются после enrichment, чтобы
  учитывать salary/company и другие поля из метаданных. Если источник этих полей
  не отдаёт, фильтр по ним не сработает. Пользователь должен
  заранее открыть/запустить бота, иначе
  `sendMessage` вернёт ошибку, а job уйдёт в retry → failed (видно в `jobs`).
- Exactly-once не гарантируется: crash между `sendMessage` и записью состояния
  может дать дубль; состояние попыток хранится в `jobs`.
- TTL считается от `source_date` (дата сообщения), не от момента импорта.
- Неизвестный автор → `pending`; квота учитывает active+pending и не истёкшие;
  истёкшие квоту не расходуют. При live-превышении квоты старейшие active/pending
  записи получают `visibility=evicted`, новая публикуется; сообщение в Telegram
  не удаляется. History import не вытесняет live-записи, а пропускает лишние.
- Несколько досок могут быть привязаны к одному `(chat_id, topic_id)`; каждое сообщение проходит по всем привязанным доскам и фильтруется их `allowed_domains`. Повторная доска с тем же source разрешена; дубли Publication отсекаются ключом `(board_id, chat_id, message_id, canonical_url)`.
- Конфиг строгий и явный (дефолтов в API нет); документированные дефолты для демо:
  TTL 30 дней, quota 5, `members`, `automatic`.
- `author_key = HMAC(board_secret, telegram_id)`; секрет не переносится при
  export/import → кросс-инстанс атрибуция автора ограничена.
- Export не содержит секретов; `import-bundle` идемпотентен по `(url, source_date)`.

## 7. Хранилище

- `DATABASE_URL` задан → PostgreSQL (миграции на старте), иначе SQLite
  (`DATABASE_PATH`, поддерживается `:memory:`).
- Compose публикует PG на `127.0.0.1:5433` — для host-поллера.
- Тесты: по умолчанию SQLite (**170 passed**, 11 PG skipped); browser e2e
  `npx playwright test` (**14 passed**); Postgres отдельно:
  `TEST_DATABASE_URL=postgres://chatlens:chatlens@127.0.0.1:5433/chatlens npm run test:pg`
  (11 passed).
- Volume `chatlens-pg`; старый `chatlens-data` (SQLite) больше не используется.

## 8. Docker

- Compose подхватывает `.env`; прокинуты `TELEGRAM_MODE`, `TELEGRAM_INSTANCE`,
  `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `DATABASE_URL`, billing-переменные.
- Local: `docker compose -p chatlens-local -f docker-compose.yml up -d --build`.
- Prod: используй `./scripts/deploy-prod.sh` (rsync + production compose +
  health/data checks). Скрипт всегда передаёт
  `-p chatlens-prod -f docker-compose.prod.yml`.
- Не запускать local `docker-compose.yml` с `-p chatlens-prod`: он пересоздаст
  prod-контейнеры с local-volume. Health: `/health/ready`.
- Если текущий shell без группы `docker` — `sg docker -c "..."`; после `usermod`
  нужен re-login (или `newgrp docker`).
- `chatlens` контейнер `read_only`, `tmpfs /tmp`, БД в named volume.

## 9. Web / Mini App

- `npm run dev:web` → `:5174`; прокси на API `:3000` (`CHATLENS_API_PORT`).
- Вкладка «Подписки» доступна по `?tab=subscriptions`; хранит typed filter и
  `enabled` для текущего Member+Board. Уведомления придут только после
  `enabled=true` и запуска бота пользователем.
- Вкладка «Правила» доступна по `?tab=rules`; это read-only объяснение на
  русском с фактическими `allowed_domains`, сроком, лимитом, доступом и
  модерацией доски. Она не загружает listing'и; метаданные доски запрашиваются
  с проверкой членства.
- Администратор меняет белый список ссылок в панели «Белый список ссылок»
  (`PUT /v1/boards/:id/allowed-domains`, `expectedVersion` обязателен). Домены
  можно вставлять как полные `https://...` адреса — сохранится hostname;
  поддомены разрешаются суффиксным совпадением. Изменение не пересматривает уже
  опубликованные карточки.
- При `BILLING_ENABLED=1` админ видит панель «Оплата доски»: статус, цену,
  кнопки счёта и обновления. С 2026-12-11 в проде `BILLING_ENFORCE=1`; локально
  `BILLING_ENFORCE=0` оставляет доступ открытым для
  тестирования; `1` включает read-only/closed.
- Локальная авторизация: Telegram user id + admin-toggle (localStorage). В реальном
  WebApp initData уходит в `/v1/auth/telegram` и возвращает bearer-токен.
- Discovery досок для общего source: `?chat_id=<id>&topic_id=<id>` в URL,
  `tgWebAppStartParam` вида `chat:<id>`/`chat_id=<id>`, Telegram `chat` metadata
  или сохранённый последний source. Одна доступная доска открывается сразу;
  несколько — показывают нижний лист выбора, последняя использованная подсвечена,
  но не открывается автоматически. Явный `?board=<id>` всегда главнее; при смене
  доски сбрасываются фильтры, пагинация, избранное, черновик подписки, billing и
  admin-toggle. Бот пока не генерирует per-source ссылки автоматически.
- Mini App открывается через публичный `https://chatlens.specgraph.tech/` и меню-кнопку
  `web_app`; `http://127.0.0.1:5174` Telegram не примет.
- Vite иногда отдаёт **устаревший CSS** (HMR miss) → перезапустить dev-сервер.
- Скриншоты: `web/scripts/screenshots.sh "<url>"` (Chromium в Docker), смотреть PNG.
  Обязательные ширины 234/312 перед «готово» (правило в AGENTS.md).
- Уже исправлено: overflow на 234px (grid/tabs/controls) и обрезание бейджа на
  длинных URL.
- Browser e2e: `npm run test:e2e` (Playwright; первый запуск —
  `npx playwright install chromium`).

## 10. Cloud billing (Stars XTR)

- Self-hosted: `BILLING_ENABLED=0` (по умолчанию), billing-маршруты не
  регистрируются и отвечают 404.
- Cloud: `BILLING_ENABLED=1`, `BILLING_PRICE_STARS=<int>`,
  `BILLING_SECRET=<random>`. Цена — конфигурация, не хардкод.
- Управление прод-настройками без ручного редактирования `.env`:
  ```sh
  ./scripts/set-prod-billing.sh show
  ./scripts/set-prod-billing.sh price 1
  ./scripts/set-prod-billing.sh enforce 0
  ./scripts/set-prod-billing.sh enable   # создаёт secret, если его нет
  ./scripts/set-prod-billing.sh disable
  ```
  Скрипт делает backup `.env`, обновляет только разрешённые ключи, пересоздаёт
  `api` через `docker-compose.prod.yml` и ждёт `/health/ready`.
- `BILLING_ENFORCE=0` (по умолчанию) — счёт/оплата работают, но доступ не
  блокируется: удобно для реального тестирования админом. `BILLING_ENFORCE=1`
  включает read-only/closed после истечения; включать после live-проверки.
- `POST /v1/boards/:id/billing/invoice` (только Administrator) создаёт
  подписанный payload, привязанный к Board, payer и сумме. Клиентский результат
  счёта ничего не активирует.
- Telegram присылает `pre_checkout_query` (проверяется и подтверждается до
  дедлайна) и `successful_payment` (проверяются сумма, валюта, payer, подпись).
  Активация — только после записи Payment с уникальным
  `telegram_payment_charge_id`; повтор не продлевает период дважды.
- MVP: one-time 30 дней. Если Telegram передал `subscription_expiration_date`,
  используется он. При `BILLING_ENFORCE=1` истёкшая доска read-only для админа,
  участникам закрыта; строки не удаляются.
- Возврат: сначала официальный Bot API `refundStarPayment`, затем локальная
  сверка (пересчитывает entitlement по оставшимся платежам):
  ```sh
  npm run billing:reconcile -- <telegram_payment_charge_id> --refund-stars
  ```
  Без `--refund-stars`, если возврат уже сделан вручную. Recurring Stars
  subscriptions в MVP не поддерживаются; `editUserStarSubscription` вручную
  только после расширения модели.
- Live-платежи в тестах не используются; реальный smoke требует явного
  разрешения оператора.
- Live Stars smoke (1 Star):
  1. Открой Mini App под реальным администратором доски и включи чекбокс admin.
  2. В панели «Оплата доски» проверь `1 XTR / 30 дней`, нажми «Получить счёт».
  3. В native invoice проверь сумму 1 Star и оплати; не платить, если сумма/описание неверные.
  4. После `invoiceClosed=paid` нажми «Обновить»; статус должен стать `active`.
  5. Проверь запись платежа и срок:
     ```sh
     ./scripts/set-prod-billing.sh show
     ssh -i ~/.ssh/chatlens_deploy_ed25519 root@46.229.214.241 \
       "cd /opt/chatlens && docker compose -p chatlens-prod -f docker-compose.prod.yml \
       exec -T db psql -U chatlens -d chatlens -Atc \
       \"select count(*), coalesce(sum(amount),0), max(expires_at) from payments;\""
     ```
  6. В логах не должно быть `billing payment rejected`; запись Payment должна
     появиться ровно один раз.

## 11. Production deployment (Timeweb VPS, Russia)

- Host `46.229.214.241` (Timeweb, SPb); domain `chatlens.specgraph.tech` with an A record at reg.ru.
- ChatLens runs as compose project `chatlens-prod` (`db`, `api`, `web`) with
  `TELEGRAM_FAKE_AUTH=0`, `TELEGRAM_MODE=webhook` and
  `TELEGRAM_WEBHOOK_URL=https://chatlens.specgraph.tech/v1/telegram/webhook/default`.
  Polling was unreliable on the container egress (missed `pre_checkout_query`).
- `/opt/chatlens` is not a git checkout; sync source over rsync (exclude `.env`,
  `node_modules`, `dist`) and build with `docker-compose.prod.yml` explicitly.
- Public 443 is owned by the Platform Caddy ingress (`managed.specgraph.tech`). We added a
  host site block `chatlens.specgraph.tech:8443` with a static Let's Encrypt cert and
  `reverse_proxy chatlens-prod-web-1:80`, and attached the ingress to `chatlens-prod_default`.
- Ingress config is patched; backups live next to it as `Caddyfile.bak.*` and
  `docker-compose.hosted-managed-production.example.yml.bak.*`. Recreate with:
  ```sh
  docker compose -p platform-managed-production \
    --env-file /etc/0al/hosted-managed-production.env \
    -f /srv/0al/platform/docker-compose.hosted-managed-production.example.yml \
    up -d --no-deps --force-recreate managed-operation-ingress
  ```
- Certificates: the host Caddy (`chatlens-prod-caddy`) renews via HTTP-01 on `:80`;
  `/usr/local/bin/chatlens-cert-sync.sh` (daily cron `/etc/cron.d/chatlens-cert`) copies a
  renewed cert/key into `/srv/0al/secrets` and restarts the ingress only when it changed.
- VPN nuance: the server is in Russia; some VPN exit countries block or fail to resolve
  Russian IPs. Use a USA exit or split-tunnel/bypass `*.specgraph.tech`; direct access works.
- Rollback: restore the `.bak.*` Caddyfile + compose and recreate the ingress, then verify
  `https://managed.specgraph.tech/v1/health`.

## 12. Приоритет и известные пробелы

Порядок работ: real access wiring (getChatMember + sessions) → webhook+tunnel+menu →
enrichment/SSRF → subscriptions/outbox → browser e2e/worker → **billing — последним**
(явное решение).

Сделано: реальный доступ (sessions + getChatMember), постоянный HTTPS, enrichment/SSRF,
подписки/outbox/worker доставки в бота, UI подписок, browser e2e (Playwright),
cert sync, Stars billing backend/webhook + refund reconciliation CLI.

Webhook mode включён в production, `setWebhook` принят, `pending_update_count=0`;
live webhook ingestion проверен на Avito-публикации. Stars billing/entitlement
реализован и проверен live-платежом 1 XTR; `BILLING_ENFORCE=1` включён в проде
2026-12-11 после появления rate limiting. CSRF не применим к bearer-сессии.
Осталось: live refund smoke,
recurring-подписки. При сбое `sendMessage` job
уходит в retry/failed. Если уведомление не пришло: проверить `enabled`, фильтр,
TTL/status публикации, membership и лимит `max_active_per_author` (при полной
квоте старейшая запись вытесняется, уведомление получает новая).
