import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncInstance } from "node:sqlite";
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

const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire("node:sqlite") as typeof import("node:sqlite");

type Row = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === "string" ? value : String(value);
}

function nullableStr(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function toListing(row: Row): Listing {
  return {
    id: str(row["id"]),
    boardId: str(row["board_id"]),
    chatId: str(row["chat_id"]),
    messageId: Number(row["message_id"]),
    canonicalUrl: str(row["canonical_url"]),
    authorKey: nullableStr(row["author_key"]),
    sourceDate: str(row["source_date"]),
    expiresAt: str(row["expires_at"]),
    visibility: str(row["visibility"]) as Visibility,
    sourceStatus: str(row["source_status"]) as SourceStatus,
    entity: JSON.parse(str(row["entity"])) as Entity,
  };
}

function toSubscription(row: Row): Subscription {
  return {
    id: str(row["id"]),
    boardId: str(row["board_id"]),
    telegramUserId: str(row["telegram_user_id"]),
    filter: JSON.parse(str(row["filter"])) as Subscription["filter"],
    enabled: Number(row["enabled"]) === 1,
    createdAt: str(row["created_at"]),
  };
}

function toPayment(row: Row): Payment {
  return {
    telegramPaymentChargeId: str(row["telegram_payment_charge_id"]),
    providerPaymentChargeId: nullableStr(row["provider_payment_charge_id"]),
    boardId: str(row["board_id"]),
    telegramUserId: str(row["telegram_user_id"]),
    amount: Number(row["amount"]),
    currency: str(row["currency"]),
    paidAt: str(row["paid_at"]),
    expiresAt: str(row["expires_at"]),
    refundedAt: nullableStr(row["refunded_at"]),
  };
}

function stableNegativeId(key: string): number {
  let hash = 5381;
  for (let index = 0; index < key.length; index += 1) {
    hash = ((hash * 33) ^ key.charCodeAt(index)) >>> 0;
  }
  return -(hash % 2147483647) - 1;
}

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS boards (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  topic_id TEXT,
  config_version INTEGER NOT NULL,
  config TEXT NOT NULL,
  secret TEXT NOT NULL,
  billing_state TEXT NOT NULL,
  billing_expires_at TEXT,
  created_at TEXT NOT NULL
);

DROP INDEX IF EXISTS boards_chat_topic;
CREATE INDEX IF NOT EXISTS boards_source_lookup
  ON boards (chat_id, topic_id, created_at);

CREATE TABLE IF NOT EXISTS board_configs (
  board_id TEXT NOT NULL REFERENCES boards(id),
  version INTEGER NOT NULL,
  config TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (board_id, version)
);

CREATE TABLE IF NOT EXISTS payments (
  telegram_payment_charge_id TEXT PRIMARY KEY,
  provider_payment_charge_id TEXT,
  board_id TEXT NOT NULL REFERENCES boards(id),
  telegram_user_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  paid_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  refunded_at TEXT
);

CREATE INDEX IF NOT EXISTS payments_board
  ON payments (board_id, expires_at);

CREATE TABLE IF NOT EXISTS source_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_instance_id TEXT NOT NULL,
  update_id INTEGER NOT NULL,
  payload_min TEXT NOT NULL,
  state TEXT NOT NULL,
  received_at TEXT NOT NULL,
  UNIQUE (bot_instance_id, update_id)
);

CREATE TABLE IF NOT EXISTS publications (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id),
  chat_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  canonical_url TEXT NOT NULL,
  author_key TEXT,
  source_date TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  visibility TEXT NOT NULL,
  source_status TEXT NOT NULL,
  entity TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (board_id, chat_id, message_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS publications_catalog
  ON publications (board_id, visibility, source_date);
CREATE INDEX IF NOT EXISTS publications_expires
  ON publications (expires_at);
CREATE INDEX IF NOT EXISTS publications_canonical
  ON publications (canonical_url);

CREATE TABLE IF NOT EXISTS favorites (
  board_id TEXT NOT NULL REFERENCES boards(id),
  telegram_user_id TEXT NOT NULL,
  publication_id TEXT NOT NULL REFERENCES publications(id),
  UNIQUE (board_id, telegram_user_id, publication_id)
);

CREATE TABLE IF NOT EXISTS board_blocks (
  board_id TEXT NOT NULL REFERENCES boards(id),
  author_key TEXT NOT NULL,
  UNIQUE (board_id, author_key)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id),
  telegram_user_id TEXT NOT NULL,
  filter TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (board_id, telegram_user_id)
);

CREATE INDEX IF NOT EXISTS subscriptions_board_enabled
  ON subscriptions (board_id, enabled);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  run_at TEXT NOT NULL,
  lease_until TEXT,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS jobs_lease ON jobs (kind, state, run_at);
`;

export class SqliteRepository implements Repository {
  readonly kind = "sqlite" as const;
  private readonly db: DatabaseSyncInstance;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
    const columns = this.db.prepare("PRAGMA table_info(boards)").all() as Row[];
    if (!columns.some((column) => column["name"] === "billing_expires_at")) {
      this.db.exec("ALTER TABLE boards ADD COLUMN billing_expires_at TEXT");
    }
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private boardFromRow(row: Row): Board {
    return {
      id: str(row["id"]),
      chatId: str(row["chat_id"]),
      topicId: nullableStr(row["topic_id"]),
      configVersion: Number(row["config_version"]),
      config: JSON.parse(str(row["config"])) as BoardConfig,
      secret: str(row["secret"]),
      billingState: str(row["billing_state"]),
      billingExpiresAt: nullableStr(row["billing_expires_at"]),
      createdAt: str(row["created_at"]),
    };
  }

  async createBoard(input: CreateBoardInput): Promise<Board> {
    const id = randomUUID();
    const config: BoardConfig = input.config;
    const topicId = config.source.topic_id ?? null;
    this.transaction(() => {
      this.db
        .prepare(
          "INSERT INTO boards (id, chat_id, topic_id, config_version, config, secret, billing_state, billing_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          id,
          config.source.chat_id,
          topicId,
          1,
          JSON.stringify(config),
          input.secret,
          "inactive",
          null,
          input.now,
        );
      this.db
        .prepare("INSERT INTO board_configs (board_id, version, config, created_at) VALUES (?, ?, ?, ?)")
        .run(id, 1, JSON.stringify(config), input.now);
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
    const row = this.db.prepare("SELECT * FROM boards WHERE id = ?").get(boardId) as Row | undefined;
    return row ? this.boardFromRow(row) : null;
  }

  async recordPayment(input: RecordPaymentInput): Promise<RecordPaymentOutcome> {
    return this.transaction(() => {
      const board = this.db
        .prepare("SELECT id, billing_expires_at FROM boards WHERE id = ?")
        .get(input.boardId) as Row | undefined;
      if (!board) return { status: "board_missing" } as const;
      const existing = this.db
        .prepare("SELECT * FROM payments WHERE telegram_payment_charge_id = ?")
        .get(input.telegramPaymentChargeId) as Row | undefined;
      if (existing) return { status: "duplicate", payment: toPayment(existing) } as const;
      const maximum = this.db
        .prepare(
          "SELECT MAX(expires_at) AS max_expires FROM payments WHERE board_id = ? AND refunded_at IS NULL",
        )
        .get(input.boardId) as Row | undefined;
      const maxExpires = nullableStr(maximum?.["max_expires"]);
      const boardExpires = nullableStr(board["billing_expires_at"]);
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
      this.db
        .prepare(
          "INSERT INTO payments (telegram_payment_charge_id, provider_payment_charge_id, board_id, telegram_user_id, amount, currency, paid_at, expires_at, refunded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
        )
        .run(
          input.telegramPaymentChargeId,
          input.providerPaymentChargeId,
          input.boardId,
          input.telegramUserId,
          input.amount,
          input.currency,
          paidAt,
          expiresAt,
        );
      this.db
        .prepare(
          "UPDATE boards SET billing_state = 'active', billing_expires_at = ? WHERE id = ?",
        )
        .run(boardExpiresAt, input.boardId);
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
    const row = this.db
      .prepare("SELECT * FROM payments WHERE telegram_payment_charge_id = ?")
      .get(telegramPaymentChargeId) as Row | undefined;
    return row ? toPayment(row) : null;
  }

  async refundPayment(telegramPaymentChargeId: string, now: Date): Promise<Payment | null> {
    return this.transaction(() => {
      const payment = this.db
        .prepare("SELECT * FROM payments WHERE telegram_payment_charge_id = ?")
        .get(telegramPaymentChargeId) as Row | undefined;
      if (!payment) return null;
      if (!payment["refunded_at"]) {
        this.db
          .prepare("UPDATE payments SET refunded_at = ? WHERE telegram_payment_charge_id = ?")
          .run(now.toISOString(), telegramPaymentChargeId);
      }
      const remaining = this.db
        .prepare(
          "SELECT paid_at FROM payments WHERE board_id = ? AND refunded_at IS NULL ORDER BY paid_at",
        )
        .all(str(payment["board_id"])) as Row[];
      let expiresAt: string | null = null;
      for (const row of remaining) {
        expiresAt = nextBillingExpiry(expiresAt, new Date(str(row["paid_at"])));
      }
      this.db
        .prepare("UPDATE boards SET billing_state = ?, billing_expires_at = ? WHERE id = ?")
        .run(expiresAt ? "active" : "inactive", expiresAt, str(payment["board_id"]));
      return toPayment({
        ...payment,
        refunded_at: payment["refunded_at"] ?? now.toISOString(),
      });
    });
  }

  async listPayments(boardId: string): Promise<Payment[]> {
    const rows = this.db
      .prepare("SELECT * FROM payments WHERE board_id = ? ORDER BY paid_at")
      .all(boardId) as Row[];
    return rows.map(toPayment);
  }

  async findBoardsByChat(chatId: string, topicId: string | null): Promise<Board[]> {
    const rows = this.db
      .prepare(
        "SELECT * FROM boards WHERE chat_id = ? AND ((topic_id IS NULL AND ? IS NULL) OR topic_id = ?) ORDER BY created_at, id",
      )
      .all(chatId, topicId, topicId) as Row[];
    return rows.map((row) => this.boardFromRow(row));
  }

  async updateBoardConfig(
    boardId: string,
    expectedVersion: number,
    config: BoardConfig,
    now: string,
  ): Promise<{ version: number } | "conflict" | null> {
    return this.transaction(() => {
      const row = this.db
        .prepare("SELECT config_version FROM boards WHERE id = ?")
        .get(boardId) as Row | undefined;
      if (!row) return null;
      const current = Number(row["config_version"]);
      if (current !== expectedVersion) return "conflict";
      const next = current + 1;
      const topicId = config.source.topic_id ?? null;
      this.db
        .prepare("INSERT INTO board_configs (board_id, version, config, created_at) VALUES (?, ?, ?, ?)")
        .run(boardId, next, JSON.stringify(config), now);
      this.db
        .prepare("UPDATE boards SET config = ?, config_version = ?, chat_id = ?, topic_id = ? WHERE id = ?")
        .run(JSON.stringify(config), next, config.source.chat_id, topicId, boardId);
      return { version: next };
    });
  }

  async recordEvent(
    botInstanceId: string,
    updateId: number,
    payload: unknown,
  ): Promise<{ duplicate: boolean }> {
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO source_events (bot_instance_id, update_id, payload_min, state, received_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(botInstanceId, updateId, JSON.stringify(payload), "accepted", new Date().toISOString());
    return { duplicate: Number(result.changes) === 0 };
  }

  async upsertOccurrence(input: OccurrenceInput): Promise<UpsertOutcome> {
    return this.transaction(() => {
      const existing = this.db
        .prepare(
          "SELECT id FROM publications WHERE board_id = ? AND chat_id = ? AND message_id = ? AND canonical_url = ?",
        )
        .get(input.board.id, input.chatId, input.messageId, input.canonicalUrl) as Row | undefined;
      if (existing) return { status: "duplicate", id: str(existing["id"]) };

      if (input.authorKey) {
        const blocked = this.db
          .prepare("SELECT 1 AS hit FROM board_blocks WHERE board_id = ? AND author_key = ?")
          .get(input.board.id, input.authorKey) as Row | undefined;
        if (blocked) return { status: "blocked" };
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
        const count = this.db
          .prepare(
            "SELECT COUNT(*) AS n FROM publications WHERE board_id = ? AND author_key = ? AND visibility IN ('active','pending') AND expires_at > ?",
          )
          .get(input.board.id, input.authorKey, nowIso) as Row;
        const activeCount = Number(count["n"]);
        const limit = input.board.config.publication.max_active_per_author;
        if (activeCount >= limit) {
          if (visibility === "active" && input.evictOverQuota) {
            const excess = activeCount - limit + 1;
            this.db
              .prepare(
                "UPDATE publications SET visibility = 'evicted', updated_at = ? WHERE id IN (SELECT id FROM publications WHERE board_id = ? AND author_key = ? AND visibility IN ('active','pending') AND expires_at > ? ORDER BY source_date ASC, id ASC LIMIT ?)",
              )
              .run(nowIso, input.board.id, input.authorKey, nowIso, excess);
          } else {
            return { status: "quota" };
          }
        }
      }

      const id = randomUUID();
      this.db
        .prepare(
          "INSERT INTO publications (id, board_id, chat_id, message_id, canonical_url, author_key, source_date, expires_at, visibility, source_status, entity, schema_version, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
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
    const placeholders = keepUrls.map(() => "?").join(",");
    const keepClause = keepUrls.length
      ? `AND canonical_url NOT IN (${placeholders})`
      : "";
    const result = this.db
      .prepare(
        `UPDATE publications SET visibility = 'hidden', updated_at = ? WHERE board_id = ? AND chat_id = ? AND message_id = ? AND visibility IN ('active','pending') ${keepClause}`,
      )
      .run(now.toISOString(), boardId, chatId, messageId, ...keepUrls);
    return Number(result.changes);
  }

  async listOccurrences(boardId: string, chatId: string, messageId: number): Promise<Listing[]> {
    const rows = this.db
      .prepare(
        "SELECT * FROM publications WHERE board_id = ? AND chat_id = ? AND message_id = ? ORDER BY source_date DESC",
      )
      .all(boardId, chatId, messageId) as Row[];
    return rows.map(toListing);
  }

  async getPublication(boardId: string, id: string): Promise<Listing | null> {
    const row = this.db
      .prepare("SELECT * FROM publications WHERE board_id = ? AND id = ?")
      .get(boardId, id) as Row | undefined;
    return row ? toListing(row) : null;
  }

  async listCatalog(input: ListCatalogInput): Promise<ListCatalogResult> {
    const filters = input.filters ?? {};
    const params: (string | number)[] = [input.boardId, input.now.toISOString()];
    const clauses: string[] = ["rn = 1"];

    if (filters.q) {
      clauses.push("(canonical_url LIKE ? OR entity LIKE ?)");
      const like = `%${filters.q}%`;
      params.push(like, like);
    }

    const addString = (key: string, value: string | undefined): void => {
      if (value === undefined) return;
      clauses.push(`json_extract(entity, '$.${key}') = ?`);
      params.push(value);
    };
    const addMin = (key: string, value: number | undefined): void => {
      if (value === undefined) return;
      clauses.push(`json_extract(entity, '$.${key}') >= ?`);
      params.push(value);
    };
    const addMax = (key: string, value: number | undefined): void => {
      if (value === undefined) return;
      clauses.push(`json_extract(entity, '$.${key}') <= ?`);
      params.push(value);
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
      clauses.push("json_extract(entity, '$.remote') = ?");
      params.push(filters.remote ? 1 : 0);
    }

    if (input.cursor) {
      clauses.push("(source_date < ? OR (source_date = ? AND id < ?))");
      params.push(input.cursor.sourceDate, input.cursor.sourceDate, input.cursor.id);
    }

    const limit = Math.min(Math.max(input.limit, 1), 100);
    params.push(limit + 1);
    const sql = `
      WITH ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY canonical_url ORDER BY source_date DESC, message_id DESC, id DESC) AS rn
        FROM publications
        WHERE board_id = ? AND visibility = 'active' AND source_status <> 'unavailable' AND expires_at > ?
      )
      SELECT * FROM ranked WHERE ${clauses.join(" AND ")}
      ORDER BY source_date DESC, id DESC
      LIMIT ?
    `;
    const rows = this.db.prepare(sql).all(...params) as Row[];
    const items = rows.slice(0, limit).map(toListing);
    const hasMore = rows.length > limit;
    const last = items.at(-1);
    const nextCursor: CatalogCursor | null =
      hasMore && last ? { sourceDate: last.sourceDate, id: last.id } : null;
    return { items, nextCursor };
  }

  async listAllPublications(boardId: string): Promise<Listing[]> {
    const rows = this.db
      .prepare("SELECT * FROM publications WHERE board_id = ? ORDER BY source_date DESC")
      .all(boardId) as Row[];
    return rows.map(toListing);
  }

  async importPublications(
    board: Board,
    records: readonly ImportedPublication[],
    now: Date,
  ): Promise<{ imported: number; skipped: number }> {
    return this.transaction(() => {
      let imported = 0;
      let skipped = 0;
      const statement = this.db.prepare(
        "INSERT OR IGNORE INTO publications (id, board_id, chat_id, message_id, canonical_url, author_key, source_date, expires_at, visibility, source_status, entity, schema_version, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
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
        const result = statement.run(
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
        );
        if (Number(result.changes) > 0) imported += 1;
        else skipped += 1;
      }
      return { imported, skipped };
    });
  }

  async listMine(boardId: string, authorKey: string, now: Date): Promise<Listing[]> {
    const rows = this.db
      .prepare(
        "SELECT * FROM publications WHERE board_id = ? AND author_key = ? AND expires_at > ? ORDER BY source_date DESC",
      )
      .all(boardId, authorKey, now.toISOString()) as Row[];
    return rows.map(toListing);
  }

  async listModerationQueue(boardId: string, now: Date): Promise<Listing[]> {
    const rows = this.db
      .prepare(
        "SELECT * FROM publications WHERE board_id = ? AND visibility = 'pending' AND expires_at > ? ORDER BY source_date DESC LIMIT 200",
      )
      .all(boardId, now.toISOString()) as Row[];
    return rows.map(toListing);
  }

  async setVisibility(boardId: string, id: string, visibility: Visibility): Promise<boolean> {
    const result = this.db
      .prepare("UPDATE publications SET visibility = ?, updated_at = ? WHERE board_id = ? AND id = ?")
      .run(visibility, new Date().toISOString(), boardId, id);
    return Number(result.changes) > 0;
  }

  async enqueueEnrichment(input: EnqueueEnrichmentInput): Promise<void> {
    const nowIso = input.now.toISOString();
    this.db
      .prepare(
        "INSERT OR IGNORE INTO jobs (id, kind, dedupe_key, payload, attempts, run_at, lease_until, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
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
      );
  }

  async leaseJob(now: Date, leaseMs: number): Promise<EnrichmentJob | null> {
    return this.transaction(() => {
      const nowIso = now.toISOString();
      const row = this.db
        .prepare(
          "SELECT * FROM jobs WHERE kind = 'enrichment' AND run_at <= ? AND (state IN ('pending','retry') OR (state = 'running' AND (lease_until IS NULL OR lease_until < ?))) ORDER BY run_at LIMIT 1",
        )
        .get(nowIso, nowIso) as Row | undefined;
      if (!row) return null;
      const id = str(row["id"]);
      this.db
        .prepare("UPDATE jobs SET state = 'running', attempts = attempts + 1, lease_until = ?, updated_at = ? WHERE id = ?")
        .run(new Date(now.getTime() + leaseMs).toISOString(), nowIso, id);
      const payload = JSON.parse(str(row["payload"])) as {
        boardId: string;
        publicationId: string;
        url: string;
        notifySubscriptions?: boolean;
      };
      return {
        id,
        boardId: payload.boardId,
        publicationId: payload.publicationId,
        url: payload.url,
        attempts: Number(row["attempts"]) + 1,
        notifySubscriptions: payload.notifySubscriptions === true,
      };
    });
  }

  async completeJob(id: string, now: Date): Promise<void> {
    this.db
      .prepare("UPDATE jobs SET state = 'done', lease_until = NULL, updated_at = ? WHERE id = ?")
      .run(now.toISOString(), id);
  }

  async retryJob(id: string, runAt: Date): Promise<void> {
    this.db
      .prepare(
        "UPDATE jobs SET state = 'retry', run_at = ?, lease_until = NULL, updated_at = ? WHERE id = ?",
      )
      .run(runAt.toISOString(), new Date().toISOString(), id);
  }

  async failJob(id: string, now: Date): Promise<void> {
    this.db
      .prepare("UPDATE jobs SET state = 'failed', lease_until = NULL, updated_at = ? WHERE id = ?")
      .run(now.toISOString(), id);
  }

  async skipJob(id: string, now: Date): Promise<void> {
    this.db
      .prepare("UPDATE jobs SET state = 'skipped', lease_until = NULL, updated_at = ? WHERE id = ?")
      .run(now.toISOString(), id);
  }

  async upsertSubscription(input: CreateSubscriptionInput): Promise<Subscription> {
    return this.transaction(() => {
      const nowIso = input.now.toISOString();
      const existing = this.db
        .prepare("SELECT * FROM subscriptions WHERE board_id = ? AND telegram_user_id = ?")
        .get(input.boardId, input.telegramUserId) as Row | undefined;
      if (existing) {
        const id = str(existing["id"]);
        this.db
          .prepare("UPDATE subscriptions SET filter = ?, enabled = ?, updated_at = ? WHERE id = ?")
          .run(JSON.stringify(input.filter), input.enabled ? 1 : 0, nowIso, id);
        return {
          id,
          boardId: input.boardId,
          telegramUserId: input.telegramUserId,
          filter: input.filter,
          enabled: input.enabled,
          createdAt: str(existing["created_at"]),
        };
      }
      const id = randomUUID();
      this.db
        .prepare(
          "INSERT INTO subscriptions (id, board_id, telegram_user_id, filter, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          id,
          input.boardId,
          input.telegramUserId,
          JSON.stringify(input.filter),
          input.enabled ? 1 : 0,
          nowIso,
          nowIso,
        );
      return {
        id,
        boardId: input.boardId,
        telegramUserId: input.telegramUserId,
        filter: input.filter,
        enabled: input.enabled,
        createdAt: nowIso,
      };
    });
  }

  async listSubscriptions(boardId: string, telegramUserId: string): Promise<Subscription[]> {
    const rows = this.db
      .prepare(
        "SELECT * FROM subscriptions WHERE board_id = ? AND telegram_user_id = ? ORDER BY created_at",
      )
      .all(boardId, telegramUserId) as Row[];
    return rows.map(toSubscription);
  }

  async listEnabledSubscriptions(boardId: string): Promise<Subscription[]> {
    const rows = this.db
      .prepare("SELECT * FROM subscriptions WHERE board_id = ? AND enabled = 1 ORDER BY created_at")
      .all(boardId) as Row[];
    return rows.map(toSubscription);
  }

  async getSubscription(boardId: string, id: string): Promise<Subscription | null> {
    const row = this.db
      .prepare("SELECT * FROM subscriptions WHERE board_id = ? AND id = ?")
      .get(boardId, id) as Row | undefined;
    return row ? toSubscription(row) : null;
  }

  async deleteSubscription(
    boardId: string,
    telegramUserId: string,
    id: string,
  ): Promise<boolean> {
    const result = this.db
      .prepare("DELETE FROM subscriptions WHERE board_id = ? AND telegram_user_id = ? AND id = ?")
      .run(boardId, telegramUserId, id);
    return Number(result.changes) > 0;
  }

  async enqueueNotification(input: EnqueueNotificationInput): Promise<void> {
    const nowIso = input.now.toISOString();
    this.db
      .prepare(
        "INSERT OR IGNORE INTO jobs (id, kind, dedupe_key, payload, attempts, run_at, lease_until, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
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
      );
  }

  async leaseNotification(now: Date, leaseMs: number): Promise<NotificationJob | null> {
    return this.transaction(() => {
      const nowIso = now.toISOString();
      const row = this.db
        .prepare(
          "SELECT * FROM jobs WHERE kind = 'notification' AND run_at <= ? AND (state IN ('pending','retry') OR (state = 'running' AND (lease_until IS NULL OR lease_until < ?))) ORDER BY run_at LIMIT 1",
        )
        .get(nowIso, nowIso) as Row | undefined;
      if (!row) return null;
      const id = str(row["id"]);
      this.db
        .prepare("UPDATE jobs SET state = 'running', attempts = attempts + 1, lease_until = ?, updated_at = ? WHERE id = ?")
        .run(new Date(now.getTime() + leaseMs).toISOString(), nowIso, id);
      const payload = JSON.parse(str(row["payload"])) as {
        boardId: string;
        subscriptionId: string;
        publicationId: string;
        telegramUserId: string;
      };
      return {
        id,
        boardId: payload.boardId,
        subscriptionId: payload.subscriptionId,
        publicationId: payload.publicationId,
        telegramUserId: payload.telegramUserId,
        attempts: Number(row["attempts"]) + 1,
      };
    });
  }

  async updatePublicationSource(
    boardId: string,
    publicationId: string,
    entity: Entity,
    sourceStatus: SourceStatus,
    now: Date,
  ): Promise<void> {
    this.db
      .prepare(
        "UPDATE publications SET entity = ?, source_status = ?, updated_at = ? WHERE board_id = ? AND id = ?",
      )
      .run(JSON.stringify(entity), sourceStatus, now.toISOString(), boardId, publicationId);
  }

  async addFavorite(
    boardId: string,
    telegramUserId: string,
    publicationId: string,
  ): Promise<boolean> {
    const publication = await this.getPublication(boardId, publicationId);
    if (!publication) return false;
    this.db
      .prepare("INSERT OR IGNORE INTO favorites (board_id, telegram_user_id, publication_id) VALUES (?, ?, ?)")
      .run(boardId, telegramUserId, publicationId);
    return true;
  }

  async removeFavorite(
    boardId: string,
    telegramUserId: string,
    publicationId: string,
  ): Promise<boolean> {
    const result = this.db
      .prepare("DELETE FROM favorites WHERE board_id = ? AND telegram_user_id = ? AND publication_id = ?")
      .run(boardId, telegramUserId, publicationId);
    return Number(result.changes) > 0;
  }

  async listFavorites(boardId: string, telegramUserId: string, now: Date): Promise<Listing[]> {
    const rows = this.db
      .prepare(
        `SELECT p.* FROM favorites f JOIN publications p ON p.id = f.publication_id AND p.board_id = f.board_id
         WHERE f.board_id = ? AND f.telegram_user_id = ? AND p.visibility = 'active' AND p.source_status <> 'unavailable' AND p.expires_at > ?
         ORDER BY p.source_date DESC`,
      )
      .all(boardId, telegramUserId, now.toISOString()) as Row[];
    return rows.map(toListing);
  }

  async blockAuthor(boardId: string, authorKey: string): Promise<void> {
    this.db
      .prepare("INSERT OR IGNORE INTO board_blocks (board_id, author_key) VALUES (?, ?)")
      .run(boardId, authorKey);
  }

  async isBlocked(boardId: string, authorKey: string): Promise<boolean> {
    const row = this.db
      .prepare("SELECT 1 AS hit FROM board_blocks WHERE board_id = ? AND author_key = ?")
      .get(boardId, authorKey) as Row | undefined;
    return row !== undefined;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
