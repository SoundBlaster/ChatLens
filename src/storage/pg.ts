import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { Pool as PoolType, PoolClient as PoolClientType, QueryResultRow } from "pg";
import { expiresAt, initialVisibility, isExpired } from "../domain/lifecycle.js";
import { nextBillingExpiry } from "../domain/billing.js";
import type { Board, BoardConfig, Entity, SourceStatus, Visibility } from "../domain/types.js";
import type {
  CatalogCursor,
  CreateBoardInput,
  CreateSubscriptionInput,
  EnqueueEnrichmentInput,
  EnqueueNotificationInput,
  EnrichmentJob,
  ImportedPublication,
  ListCatalogInput,
  ListCatalogResult,
  Listing,
  NotificationJob,
  OccurrenceInput,
  Payment,
  RecordPaymentInput,
  RecordPaymentOutcome,
  Repository,
  Subscription,
  UpsertOutcome,
} from "./repository.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS boards (
  id uuid PRIMARY KEY,
  chat_id text NOT NULL,
  topic_id text,
  config_version integer NOT NULL,
  config jsonb NOT NULL,
  secret text NOT NULL,
  billing_state text NOT NULL,
  billing_expires_at timestamptz,
  created_at timestamptz NOT NULL
);

DROP INDEX IF EXISTS boards_chat_topic;
CREATE INDEX IF NOT EXISTS boards_source_lookup
  ON boards (chat_id, topic_id, created_at);

CREATE TABLE IF NOT EXISTS board_configs (
  board_id uuid NOT NULL REFERENCES boards(id),
  version integer NOT NULL,
  config jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (board_id, version)
);

CREATE TABLE IF NOT EXISTS payments (
  telegram_payment_charge_id text PRIMARY KEY,
  provider_payment_charge_id text,
  board_id uuid NOT NULL REFERENCES boards(id),
  telegram_user_id text NOT NULL,
  amount integer NOT NULL,
  currency text NOT NULL,
  paid_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  refunded_at timestamptz
);

CREATE INDEX IF NOT EXISTS payments_board
  ON payments (board_id, expires_at);

CREATE TABLE IF NOT EXISTS source_events (
  id bigserial PRIMARY KEY,
  bot_instance_id text NOT NULL,
  update_id bigint NOT NULL,
  payload_min jsonb NOT NULL,
  state text NOT NULL,
  received_at timestamptz NOT NULL,
  UNIQUE (bot_instance_id, update_id)
);

CREATE TABLE IF NOT EXISTS publications (
  id uuid PRIMARY KEY,
  board_id uuid NOT NULL REFERENCES boards(id),
  chat_id text NOT NULL,
  message_id bigint NOT NULL,
  canonical_url text NOT NULL,
  author_key text,
  source_date timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  visibility text NOT NULL,
  source_status text NOT NULL,
  entity jsonb NOT NULL,
  schema_version integer NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (board_id, chat_id, message_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS publications_catalog
  ON publications (board_id, visibility, source_date);
CREATE INDEX IF NOT EXISTS publications_expires ON publications (expires_at);
CREATE INDEX IF NOT EXISTS publications_canonical ON publications (canonical_url);

CREATE TABLE IF NOT EXISTS favorites (
  board_id uuid NOT NULL REFERENCES boards(id),
  telegram_user_id text NOT NULL,
  publication_id uuid NOT NULL REFERENCES publications(id),
  UNIQUE (board_id, telegram_user_id, publication_id)
);

CREATE TABLE IF NOT EXISTS board_blocks (
  board_id uuid NOT NULL REFERENCES boards(id),
  author_key text NOT NULL,
  UNIQUE (board_id, author_key)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id uuid PRIMARY KEY,
  board_id uuid NOT NULL REFERENCES boards(id),
  telegram_user_id text NOT NULL,
  filter jsonb NOT NULL,
  enabled boolean NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (board_id, telegram_user_id)
);

CREATE INDEX IF NOT EXISTS subscriptions_board_enabled
  ON subscriptions (board_id, enabled);

CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY,
  kind text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  run_at timestamptz NOT NULL,
  lease_until timestamptz,
  state text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS jobs_lease ON jobs (kind, state, run_at);
`;

const nodeRequire = createRequire(import.meta.url);
const { Pool } = nodeRequire("pg") as typeof import("pg");

function stableNegativeId(key: string): number {
  let hash = 5381;
  for (let index = 0; index < key.length; index += 1) {
    hash = ((hash * 33) ^ key.charCodeAt(index)) >>> 0;
  }
  return -(hash % 2147483647) - 1;
}

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function nullableIso(value: unknown): string | null {
  return value === null || value === undefined ? null : iso(value);
}

function toListing(row: QueryResultRow): Listing {
  return {
    id: String(row["id"]),
    boardId: String(row["board_id"]),
    chatId: String(row["chat_id"]),
    messageId: Number(row["message_id"]),
    canonicalUrl: String(row["canonical_url"]),
    authorKey: row["author_key"] === null || row["author_key"] === undefined ? null : String(row["author_key"]),
    sourceDate: iso(row["source_date"]),
    expiresAt: iso(row["expires_at"]),
    visibility: String(row["visibility"]) as Visibility,
    sourceStatus: String(row["source_status"]) as SourceStatus,
    entity: row["entity"] as Entity,
  };
}

function boardFromRow(row: QueryResultRow): Board {
  return {
    id: String(row["id"]),
    chatId: String(row["chat_id"]),
    topicId: row["topic_id"] === null || row["topic_id"] === undefined ? null : String(row["topic_id"]),
    configVersion: Number(row["config_version"]),
    config: row["config"] as BoardConfig,
    secret: String(row["secret"]),
    billingState: String(row["billing_state"]),
    billingExpiresAt: nullableIso(row["billing_expires_at"]),
    createdAt: iso(row["created_at"]),
  };
}

function toPayment(row: QueryResultRow): Payment {
  return {
    telegramPaymentChargeId: String(row["telegram_payment_charge_id"]),
    providerPaymentChargeId:
      row["provider_payment_charge_id"] === null ||
      row["provider_payment_charge_id"] === undefined
        ? null
        : String(row["provider_payment_charge_id"]),
    boardId: String(row["board_id"]),
    telegramUserId: String(row["telegram_user_id"]),
    amount: Number(row["amount"]),
    currency: String(row["currency"]),
    paidAt: iso(row["paid_at"]),
    expiresAt: iso(row["expires_at"]),
    refundedAt: nullableIso(row["refunded_at"]),
  };
}

function toSubscription(row: QueryResultRow): Subscription {
  return {
    id: String(row["id"]),
    boardId: String(row["board_id"]),
    telegramUserId: String(row["telegram_user_id"]),
    filter: row["filter"] as Subscription["filter"],
    enabled: row["enabled"] === true,
    createdAt: iso(row["created_at"]),
  };
}

export class PgRepository implements Repository {
  readonly kind = "postgres" as const;

  private constructor(private readonly pool: PoolType) {}

  static async create(databaseUrl: string): Promise<PgRepository> {
    const pool = new Pool({ connectionString: databaseUrl });
    const repository = new PgRepository(pool);
    await repository.migrate();
    return repository;
  }

  private async migrate(): Promise<void> {
    await this.pool.query(SCHEMA);
    await this.pool.query(
      "ALTER TABLE boards ADD COLUMN IF NOT EXISTS billing_expires_at timestamptz",
    );
  }

  private async transaction<T>(fn: (client: PoolClientType) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async createBoard(input: CreateBoardInput): Promise<Board> {
    const id = randomUUID();
    const config = input.config;
    const topicId = config.source.topic_id ?? null;
    await this.transaction(async (client) => {
      await client.query(
        "INSERT INTO boards (id, chat_id, topic_id, config_version, config, secret, billing_state, billing_expires_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [
          id,
          config.source.chat_id,
          topicId,
          1,
          JSON.stringify(config),
          input.secret,
          "inactive",
          null,
          input.now,
        ],
      );
      await client.query(
        "INSERT INTO board_configs (board_id, version, config, created_at) VALUES ($1,$2,$3,$4)",
        [id, 1, JSON.stringify(config), input.now],
      );
    });
    return {
      id,
      chatId: config.source.chat_id,
      topicId,
      configVersion: 1,
      config,
      secret: input.secret,
      billingState: "inactive",
      billingExpiresAt: null,
      createdAt: input.now,
    };
  }

  async getBoard(boardId: string): Promise<Board | null> {
    const result = await this.pool.query("SELECT * FROM boards WHERE id = $1", [boardId]);
    return result.rowCount ? boardFromRow(result.rows[0]!) : null;
  }

  async recordPayment(input: RecordPaymentInput): Promise<RecordPaymentOutcome> {
    return this.transaction(async (client) => {
      const board = await client.query(
        "SELECT id, billing_expires_at FROM boards WHERE id = $1 FOR UPDATE",
        [input.boardId],
      );
      if (!board.rowCount) return { status: "board_missing" } as const;
      const existing = await client.query(
        "SELECT * FROM payments WHERE telegram_payment_charge_id = $1",
        [input.telegramPaymentChargeId],
      );
      if (existing.rowCount) {
        return { status: "duplicate", payment: toPayment(existing.rows[0]!) } as const;
      }
      const maximum = await client.query(
        "SELECT MAX(expires_at) AS max_expires FROM payments WHERE board_id = $1 AND refunded_at IS NULL",
        [input.boardId],
      );
      const maxExpires = nullableIso(maximum.rows[0]?.["max_expires"]);
      const boardExpires = nullableIso(board.rows[0]!["billing_expires_at"]);
      const current =
        maxExpires && boardExpires
          ? Date.parse(maxExpires) >= Date.parse(boardExpires)
            ? maxExpires
            : boardExpires
          : (maxExpires ?? boardExpires);
      const reported =
        input.reportedExpiresAt && Date.parse(input.reportedExpiresAt) > input.now.getTime()
          ? input.reportedExpiresAt
          : null;
      const expiresAt = reported ?? nextBillingExpiry(current, input.now);
      const boardExpiresAt =
        current && Date.parse(current) > Date.parse(expiresAt) ? current : expiresAt;
      const paidAt = input.now.toISOString();
      await client.query(
        "INSERT INTO payments (telegram_payment_charge_id, provider_payment_charge_id, board_id, telegram_user_id, amount, currency, paid_at, expires_at, refunded_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL)",
        [
          input.telegramPaymentChargeId,
          input.providerPaymentChargeId,
          input.boardId,
          input.telegramUserId,
          input.amount,
          input.currency,
          paidAt,
          expiresAt,
        ],
      );
      await client.query(
        "UPDATE boards SET billing_state = 'active', billing_expires_at = $1 WHERE id = $2",
        [boardExpiresAt, input.boardId],
      );
      return {
        status: "recorded",
        payment: {
          telegramPaymentChargeId: input.telegramPaymentChargeId,
          providerPaymentChargeId: input.providerPaymentChargeId,
          boardId: input.boardId,
          telegramUserId: input.telegramUserId,
          amount: input.amount,
          currency: input.currency,
          paidAt,
          expiresAt,
          refundedAt: null,
        },
      } as const;
    });
  }

  async getPayment(telegramPaymentChargeId: string): Promise<Payment | null> {
    const result = await this.pool.query(
      "SELECT * FROM payments WHERE telegram_payment_charge_id = $1",
      [telegramPaymentChargeId],
    );
    return result.rowCount ? toPayment(result.rows[0]!) : null;
  }

  async refundPayment(telegramPaymentChargeId: string, now: Date): Promise<Payment | null> {
    return this.transaction(async (client) => {
      const found = await client.query(
        "SELECT * FROM payments WHERE telegram_payment_charge_id = $1",
        [telegramPaymentChargeId],
      );
      if (!found.rowCount) return null;
      const payment = found.rows[0]!;
      const boardId = String(payment["board_id"]);
      await client.query("SELECT id FROM boards WHERE id = $1 FOR UPDATE", [boardId]);
      const refundedAt = payment["refunded_at"] ?? now;
      if (!payment["refunded_at"]) {
        await client.query(
          "UPDATE payments SET refunded_at = $1 WHERE telegram_payment_charge_id = $2",
          [now, telegramPaymentChargeId],
        );
      }
      const remaining = await client.query(
        "SELECT paid_at FROM payments WHERE board_id = $1 AND refunded_at IS NULL ORDER BY paid_at",
        [boardId],
      );
      let expiresAt: string | null = null;
      for (const row of remaining.rows) {
        expiresAt = nextBillingExpiry(expiresAt, new Date(iso(row["paid_at"])));
      }
      await client.query(
        "UPDATE boards SET billing_state = $1, billing_expires_at = $2 WHERE id = $3",
        [expiresAt ? "active" : "inactive", expiresAt, boardId],
      );
      return toPayment({ ...payment, refunded_at: refundedAt });
    });
  }

  async listPayments(boardId: string): Promise<Payment[]> {
    const result = await this.pool.query(
      "SELECT * FROM payments WHERE board_id = $1 ORDER BY paid_at",
      [boardId],
    );
    return result.rows.map(toPayment);
  }

  async findBoardsByChat(chatId: string, topicId: string | null): Promise<Board[]> {
    const result = await this.pool.query(
      "SELECT * FROM boards WHERE chat_id = $1 AND topic_id IS NOT DISTINCT FROM $2 ORDER BY created_at, id",
      [chatId, topicId],
    );
    return result.rows.map((row) => boardFromRow(row));
  }

  async updateBoardConfig(
    boardId: string,
    expectedVersion: number,
    config: BoardConfig,
    now: string,
  ): Promise<{ version: number } | "conflict" | null> {
    return this.transaction(async (client) => {
      const locked = await client.query("SELECT config_version FROM boards WHERE id = $1 FOR UPDATE", [
        boardId,
      ]);
      if (!locked.rowCount) return null;
      const current = Number(locked.rows[0]!["config_version"]);
      if (current !== expectedVersion) return "conflict";
      const next = current + 1;
      const topicId = config.source.topic_id ?? null;
      await client.query(
        "INSERT INTO board_configs (board_id, version, config, created_at) VALUES ($1,$2,$3,$4)",
        [boardId, next, JSON.stringify(config), now],
      );
      await client.query(
        "UPDATE boards SET config = $1, config_version = $2, chat_id = $3, topic_id = $4 WHERE id = $5",
        [JSON.stringify(config), next, config.source.chat_id, topicId, boardId],
      );
      return { version: next };
    });
  }

  async recordEvent(
    botInstanceId: string,
    updateId: number,
    payload: unknown,
  ): Promise<{ duplicate: boolean }> {
    const result = await this.pool.query(
      "INSERT INTO source_events (bot_instance_id, update_id, payload_min, state, received_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (bot_instance_id, update_id) DO NOTHING",
      [botInstanceId, updateId, JSON.stringify(payload), "accepted", new Date().toISOString()],
    );
    return { duplicate: (result.rowCount ?? 0) === 0 };
  }

  async upsertOccurrence(input: OccurrenceInput): Promise<UpsertOutcome> {
    return this.transaction(async (client) => {
      await client.query("SELECT id FROM boards WHERE id = $1 FOR UPDATE", [input.board.id]);

      const existing = await client.query(
        "SELECT id FROM publications WHERE board_id = $1 AND chat_id = $2 AND message_id = $3 AND canonical_url = $4",
        [input.board.id, input.chatId, input.messageId, input.canonicalUrl],
      );
      if (existing.rowCount) {
        return { status: "duplicate", id: String(existing.rows[0]!["id"]) };
      }

      if (input.authorKey) {
        const blocked = await client.query(
          "SELECT 1 FROM board_blocks WHERE board_id = $1 AND author_key = $2",
          [input.board.id, input.authorKey],
        );
        if (blocked.rowCount) return { status: "blocked" };
      }

      const expires = expiresAt(new Date(input.sourceDate), input.board.config.publication.ttl_seconds);
      const expired = isExpired(expires, input.now);

      let visibility: Visibility;
      if (input.authorKey === null) {
        visibility = expired ? "expired" : "pending";
      } else {
        visibility = initialVisibility(
          input.board.config.publication.moderation,
          expires,
          input.now,
        );
      }

      if (!expired && input.authorKey) {
        const nowIso = input.now.toISOString();
        const count = await client.query(
          "SELECT COUNT(*) AS n FROM publications WHERE board_id = $1 AND author_key = $2 AND visibility IN ('active','pending') AND expires_at > $3",
          [input.board.id, input.authorKey, nowIso],
        );
        const activeCount = Number(count.rows[0]!["n"]);
        const limit = input.board.config.publication.max_active_per_author;
        if (activeCount >= limit) {
          if (visibility === "active" && input.evictOverQuota) {
            const excess = activeCount - limit + 1;
            await client.query(
              "UPDATE publications SET visibility = 'evicted', updated_at = $1 WHERE id IN (SELECT id FROM publications WHERE board_id = $2 AND author_key = $3 AND visibility IN ('active','pending') AND expires_at > $4 ORDER BY source_date ASC, id ASC LIMIT $5)",
              [nowIso, input.board.id, input.authorKey, nowIso, excess],
            );
          } else {
            return { status: "quota" };
          }
        }
      }

      const id = randomUUID();
      await client.query(
        "INSERT INTO publications (id, board_id, chat_id, message_id, canonical_url, author_key, source_date, expires_at, visibility, source_status, entity, schema_version, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
        [
          id,
          input.board.id,
          input.chatId,
          input.messageId,
          input.canonicalUrl,
          input.authorKey,
          input.sourceDate,
          expires.toISOString(),
          visibility,
          "unknown",
          JSON.stringify(input.entity),
          input.board.config.schema_version,
          input.now.toISOString(),
        ],
      );
      return { status: expired && visibility === "expired" ? "expired" : "inserted", id };
    });
  }

  async reconcileEdit(
    boardId: string,
    chatId: string,
    messageId: number,
    keepUrls: readonly string[],
    now: Date,
  ): Promise<number> {
    const params: unknown[] = [now.toISOString(), boardId, chatId, messageId];
    let keepClause = "";
    if (keepUrls.length > 0) {
      params.push(keepUrls);
      keepClause = "AND NOT (canonical_url = ANY($5::text[]))";
    }
    const result = await this.pool.query(
      `UPDATE publications SET visibility = 'hidden', updated_at = $1 WHERE board_id = $2 AND chat_id = $3 AND message_id = $4 AND visibility IN ('active','pending') ${keepClause}`,
      params,
    );
    return result.rowCount ?? 0;
  }

  async listOccurrences(boardId: string, chatId: string, messageId: number): Promise<Listing[]> {
    const result = await this.pool.query(
      "SELECT * FROM publications WHERE board_id = $1 AND chat_id = $2 AND message_id = $3 ORDER BY source_date DESC",
      [boardId, chatId, messageId],
    );
    return result.rows.map(toListing);
  }

  async getPublication(boardId: string, id: string): Promise<Listing | null> {
    const result = await this.pool.query(
      "SELECT * FROM publications WHERE board_id = $1 AND id = $2",
      [boardId, id],
    );
    return result.rowCount ? toListing(result.rows[0]!) : null;
  }

  async listCatalog(input: ListCatalogInput): Promise<ListCatalogResult> {
    const filters = input.filters ?? {};
    const params: unknown[] = [input.boardId, input.now.toISOString()];
    const clauses: string[] = ["rn = 1"];
    const nextParam = (value: unknown): string => {
      params.push(value);
      return `$${params.length}`;
    };

    if (filters.q) {
      const like = nextParam(`%${filters.q}%`);
      clauses.push(`(canonical_url ILIKE ${like} OR entity::text ILIKE ${like})`);
    }

    const addString = (key: string, value: string | undefined): void => {
      if (value === undefined) return;
      clauses.push(`entity->>'${key}' = ${nextParam(value)}`);
    };
    const addMin = (key: string, value: number | undefined): void => {
      if (value === undefined) return;
      clauses.push(`(entity->>'${key}')::numeric >= ${nextParam(value)}`);
    };
    const addMax = (key: string, value: number | undefined): void => {
      if (value === undefined) return;
      clauses.push(`(entity->>'${key}')::numeric <= ${nextParam(value)}`);
    };

    addString("category", filters.category);
    addString("condition", filters.condition);
    addString("location", filters.location);
    addString("currency", filters.currency);
    addString("company", filters.company);
    addString("seniority", filters.seniority);
    addMin("price_amount", filters.priceMin);
    addMax("price_amount", filters.priceMax);
    addMin("salary_min", filters.salaryMin);
    addMax("salary_max", filters.salaryMax);
    if (filters.remote !== undefined) {
      clauses.push(`(entity->>'remote')::boolean = ${nextParam(filters.remote)}`);
    }

    if (input.cursor) {
      const date = nextParam(input.cursor.sourceDate);
      const id = nextParam(input.cursor.id);
      clauses.push(`(source_date < ${date} OR (source_date = ${date} AND id < ${id}))`);
    }

    const limit = Math.min(Math.max(input.limit, 1), 100);
    const limitParam = nextParam(limit + 1);
    const sql = `
      WITH ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY canonical_url ORDER BY source_date DESC, message_id DESC, id DESC) AS rn
        FROM publications
        WHERE board_id = $1 AND visibility = 'active' AND source_status <> 'unavailable' AND expires_at > $2
      )
      SELECT * FROM ranked WHERE ${clauses.join(" AND ")}
      ORDER BY source_date DESC, id DESC
      LIMIT ${limitParam}
    `;
    const result = await this.pool.query(sql, params);
    const items = result.rows.slice(0, limit).map(toListing);
    const hasMore = result.rows.length > limit;
    const last = items.at(-1);
    const nextCursor: CatalogCursor | null =
      hasMore && last ? { sourceDate: last.sourceDate, id: last.id } : null;
    return { items, nextCursor };
  }

  async listAllPublications(boardId: string): Promise<Listing[]> {
    const result = await this.pool.query(
      "SELECT * FROM publications WHERE board_id = $1 ORDER BY source_date DESC",
      [boardId],
    );
    return result.rows.map(toListing);
  }

  async importPublications(
    board: Board,
    records: readonly ImportedPublication[],
    now: Date,
  ): Promise<{ imported: number; skipped: number }> {
    return this.transaction(async (client) => {
      let imported = 0;
      let skipped = 0;
      for (const record of records) {
        const sourceDate = new Date(record.sourceDate);
        if (Number.isNaN(sourceDate.getTime())) {
          skipped += 1;
          continue;
        }
        const expires = expiresAt(sourceDate, board.config.publication.ttl_seconds);
        const visibility: Visibility = isExpired(expires, now) ? "expired" : record.visibility;
        const sourceIso = sourceDate.toISOString();
        const messageId = stableNegativeId(`${record.canonicalUrl}|${sourceIso}`);
        const result = await client.query(
          "INSERT INTO publications (id, board_id, chat_id, message_id, canonical_url, author_key, source_date, expires_at, visibility, source_status, entity, schema_version, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING",
          [
            randomUUID(),
            board.id,
            board.chatId,
            messageId,
            record.canonicalUrl,
            record.authorKey,
            sourceIso,
            expires.toISOString(),
            visibility,
            record.sourceStatus,
            JSON.stringify(record.entity),
            board.config.schema_version,
            now.toISOString(),
          ],
        );
        if ((result.rowCount ?? 0) > 0) imported += 1;
        else skipped += 1;
      }
      return { imported, skipped };
    });
  }

  async listMine(boardId: string, authorKey: string, now: Date): Promise<Listing[]> {
    const result = await this.pool.query(
      "SELECT * FROM publications WHERE board_id = $1 AND author_key = $2 AND expires_at > $3 ORDER BY source_date DESC",
      [boardId, authorKey, now.toISOString()],
    );
    return result.rows.map(toListing);
  }

  async listModerationQueue(boardId: string, now: Date): Promise<Listing[]> {
    const result = await this.pool.query(
      "SELECT * FROM publications WHERE board_id = $1 AND visibility = 'pending' AND expires_at > $2 ORDER BY source_date DESC LIMIT 200",
      [boardId, now.toISOString()],
    );
    return result.rows.map(toListing);
  }

  async setVisibility(boardId: string, id: string, visibility: Visibility): Promise<boolean> {
    const result = await this.pool.query(
      "UPDATE publications SET visibility = $1, updated_at = $2 WHERE board_id = $3 AND id = $4",
      [visibility, new Date().toISOString(), boardId, id],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async enqueueEnrichment(input: EnqueueEnrichmentInput): Promise<void> {
    const nowIso = input.now.toISOString();
    await this.pool.query(
      "INSERT INTO jobs (id, kind, dedupe_key, payload, attempts, run_at, lease_until, state, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (dedupe_key) DO NOTHING",
      [
        randomUUID(),
        "enrichment",
        `enrich:${input.publicationId}`,
        JSON.stringify({
          boardId: input.boardId,
          publicationId: input.publicationId,
          url: input.url,
          notifySubscriptions: input.notifySubscriptions === true,
        }),
        0,
        nowIso,
        null,
        "pending",
        nowIso,
        nowIso,
      ],
    );
  }

  async leaseJob(now: Date, leaseMs: number): Promise<EnrichmentJob | null> {
    const nowIso = now.toISOString();
    const result = await this.pool.query(
      `WITH next AS (
         SELECT id FROM jobs
         WHERE kind = 'enrichment' AND run_at <= $1
           AND (state IN ('pending','retry') OR (state = 'running' AND (lease_until IS NULL OR lease_until < $1)))
         ORDER BY run_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE jobs SET state = 'running', attempts = attempts + 1, lease_until = $2, updated_at = $1
       FROM next WHERE jobs.id = next.id
       RETURNING jobs.*`,
      [nowIso, new Date(now.getTime() + leaseMs).toISOString()],
    );
    if (!result.rowCount) return null;
    const row = result.rows[0]!;
    const payload = row["payload"] as {
      boardId: string;
      publicationId: string;
      url: string;
      notifySubscriptions?: boolean;
    };
    return {
      id: String(row["id"]),
      boardId: payload.boardId,
      publicationId: payload.publicationId,
      url: payload.url,
      attempts: Number(row["attempts"]),
      notifySubscriptions: payload.notifySubscriptions === true,
    };
  }

  async completeJob(id: string, now: Date): Promise<void> {
    await this.pool.query(
      "UPDATE jobs SET state = 'done', lease_until = NULL, updated_at = $1 WHERE id = $2",
      [now.toISOString(), id],
    );
  }

  async retryJob(id: string, runAt: Date): Promise<void> {
    await this.pool.query(
      "UPDATE jobs SET state = 'retry', run_at = $1, lease_until = NULL, updated_at = $2 WHERE id = $3",
      [runAt.toISOString(), new Date().toISOString(), id],
    );
  }

  async failJob(id: string, now: Date): Promise<void> {
    await this.pool.query(
      "UPDATE jobs SET state = 'failed', lease_until = NULL, updated_at = $1 WHERE id = $2",
      [now.toISOString(), id],
    );
  }

  async skipJob(id: string, now: Date): Promise<void> {
    await this.pool.query(
      "UPDATE jobs SET state = 'skipped', lease_until = NULL, updated_at = $1 WHERE id = $2",
      [now.toISOString(), id],
    );
  }

  async upsertSubscription(input: CreateSubscriptionInput): Promise<Subscription> {
    const nowIso = input.now.toISOString();
    const result = await this.pool.query(
      `INSERT INTO subscriptions (id, board_id, telegram_user_id, filter, enabled, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (board_id, telegram_user_id)
       DO UPDATE SET filter = EXCLUDED.filter, enabled = EXCLUDED.enabled, updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [
        randomUUID(),
        input.boardId,
        input.telegramUserId,
        JSON.stringify(input.filter),
        input.enabled,
        nowIso,
        nowIso,
      ],
    );
    return toSubscription(result.rows[0]!);
  }

  async listSubscriptions(boardId: string, telegramUserId: string): Promise<Subscription[]> {
    const result = await this.pool.query(
      "SELECT * FROM subscriptions WHERE board_id = $1 AND telegram_user_id = $2 ORDER BY created_at",
      [boardId, telegramUserId],
    );
    return result.rows.map(toSubscription);
  }

  async listEnabledSubscriptions(boardId: string): Promise<Subscription[]> {
    const result = await this.pool.query(
      "SELECT * FROM subscriptions WHERE board_id = $1 AND enabled = true ORDER BY created_at",
      [boardId],
    );
    return result.rows.map(toSubscription);
  }

  async getSubscription(boardId: string, id: string): Promise<Subscription | null> {
    const result = await this.pool.query(
      "SELECT * FROM subscriptions WHERE board_id = $1 AND id = $2",
      [boardId, id],
    );
    return result.rowCount ? toSubscription(result.rows[0]!) : null;
  }

  async deleteSubscription(
    boardId: string,
    telegramUserId: string,
    id: string,
  ): Promise<boolean> {
    const result = await this.pool.query(
      "DELETE FROM subscriptions WHERE board_id = $1 AND telegram_user_id = $2 AND id = $3",
      [boardId, telegramUserId, id],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async enqueueNotification(input: EnqueueNotificationInput): Promise<void> {
    const nowIso = input.now.toISOString();
    await this.pool.query(
      "INSERT INTO jobs (id, kind, dedupe_key, payload, attempts, run_at, lease_until, state, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (dedupe_key) DO NOTHING",
      [
        randomUUID(),
        "notification",
        `notify:${input.subscriptionId}:${input.publicationId}`,
        JSON.stringify({
          boardId: input.boardId,
          subscriptionId: input.subscriptionId,
          publicationId: input.publicationId,
          telegramUserId: input.telegramUserId,
        }),
        0,
        nowIso,
        null,
        "pending",
        nowIso,
        nowIso,
      ],
    );
  }

  async leaseNotification(now: Date, leaseMs: number): Promise<NotificationJob | null> {
    const nowIso = now.toISOString();
    const result = await this.pool.query(
      `WITH next AS (
         SELECT id FROM jobs
         WHERE kind = 'notification' AND run_at <= $1
           AND (state IN ('pending','retry') OR (state = 'running' AND (lease_until IS NULL OR lease_until < $1)))
         ORDER BY run_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE jobs SET state = 'running', attempts = attempts + 1, lease_until = $2, updated_at = $1
       FROM next WHERE jobs.id = next.id
       RETURNING jobs.*`,
      [nowIso, new Date(now.getTime() + leaseMs).toISOString()],
    );
    if (!result.rowCount) return null;
    const row = result.rows[0]!;
    const payload = row["payload"] as {
      boardId: string;
      subscriptionId: string;
      publicationId: string;
      telegramUserId: string;
    };
    return {
      id: String(row["id"]),
      boardId: payload.boardId,
      subscriptionId: payload.subscriptionId,
      publicationId: payload.publicationId,
      telegramUserId: payload.telegramUserId,
      attempts: Number(row["attempts"]),
    };
  }

  async updatePublicationSource(
    boardId: string,
    publicationId: string,
    entity: Entity,
    sourceStatus: SourceStatus,
    now: Date,
  ): Promise<void> {
    await this.pool.query(
      "UPDATE publications SET entity = $1, source_status = $2, updated_at = $3 WHERE board_id = $4 AND id = $5",
      [JSON.stringify(entity), sourceStatus, now.toISOString(), boardId, publicationId],
    );
  }

  async addFavorite(
    boardId: string,
    telegramUserId: string,
    publicationId: string,
  ): Promise<boolean> {
    const publication = await this.getPublication(boardId, publicationId);
    if (!publication) return false;
    await this.pool.query(
      "INSERT INTO favorites (board_id, telegram_user_id, publication_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
      [boardId, telegramUserId, publicationId],
    );
    return true;
  }

  async removeFavorite(
    boardId: string,
    telegramUserId: string,
    publicationId: string,
  ): Promise<boolean> {
    const result = await this.pool.query(
      "DELETE FROM favorites WHERE board_id = $1 AND telegram_user_id = $2 AND publication_id = $3",
      [boardId, telegramUserId, publicationId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async listFavorites(boardId: string, telegramUserId: string, now: Date): Promise<Listing[]> {
    const result = await this.pool.query(
      `SELECT p.* FROM favorites f JOIN publications p ON p.id = f.publication_id AND p.board_id = f.board_id
       WHERE f.board_id = $1 AND f.telegram_user_id = $2 AND p.visibility = 'active' AND p.source_status <> 'unavailable' AND p.expires_at > $3
       ORDER BY p.source_date DESC`,
      [boardId, telegramUserId, now.toISOString()],
    );
    return result.rows.map(toListing);
  }

  async blockAuthor(boardId: string, authorKey: string): Promise<void> {
    await this.pool.query(
      "INSERT INTO board_blocks (board_id, author_key) VALUES ($1,$2) ON CONFLICT DO NOTHING",
      [boardId, authorKey],
    );
  }

  async isBlocked(boardId: string, authorKey: string): Promise<boolean> {
    const result = await this.pool.query(
      "SELECT 1 FROM board_blocks WHERE board_id = $1 AND author_key = $2",
      [boardId, authorKey],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
