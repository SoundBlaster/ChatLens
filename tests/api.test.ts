import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/api/app.js";
import { SqliteRepository } from "../src/storage/sqlite.js";

const NOW = new Date("2026-06-01T12:00:00Z");
const DATE_SECONDS = Math.floor(NOW.getTime() / 1000);

const CONFIG = {
  schema_version: 1,
  name: "Jobs",
  source: { chat_id: "-1001", topic_id: null },
  access: "members",
  entity_schema: "vacancy_v1",
  allowed_domains: ["example.com"],
  publication: {
    ttl_seconds: 3600,
    max_active_per_author: 5,
    moderation: "automatic",
    anonymous: true,
  },
};

function update(updateId = 1): Record<string, unknown> {
  const url = "https://example.com/item";
  const text = `Role ${url}`;
  return {
    update_id: updateId,
    message: {
      message_id: 1,
      date: DATE_SECONDS,
      chat: { id: -1001 },
      from: { id: 42 },
      text,
      entities: [{ type: "url", offset: text.indexOf(url), length: url.length }],
    },
  };
}

describe("HTTP API", () => {
  let app: FastifyInstance;
  let repo: SqliteRepository;

  beforeEach(() => {
    repo = new SqliteRepository();
    app = buildApp({
      repo,
      webhookSecret: "test-secret",
      botToken: "123:token",
      now: () => NOW,
    });
  });

  afterEach(async () => {
    await app.close();
    await repo.close();
  });

  async function createBoard(headers: Record<string, string> = { "x-fake-admin": "1" }) {
    return app.inject({
      method: "POST",
      url: "/v1/boards",
      headers,
      payload: { config: CONFIG },
    });
  }

  it("reports readiness", async () => {
    const response = await app.inject({ method: "GET", url: "/health/ready" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "ok" });
  });

  it("requires an administrator to create a board", async () => {
    const response = await createBoard({});
    expect(response.statusCode).toBe(403);
  });

  it("rejects invalid configuration", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { "x-fake-admin": "1" },
      payload: { config: { ...CONFIG, unknown: true } },
    });
    expect(response.statusCode).toBe(422);
  });

  it("creates boards for both built-in templates", async () => {
    for (const [template, chatId] of [
      ["vacancy_v1", "-2001"],
      ["product_v1", "-2002"],
    ] as const) {
      const created = await app.inject({
        method: "POST",
        url: "/v1/boards",
        headers: { "x-fake-admin": "1" },
        payload: {
          config: {
            ...CONFIG,
            entity_schema: template,
            source: { chat_id: chatId, topic_id: null },
          },
        },
      });
      expect(created.statusCode).toBe(201);
      const fetched = await app.inject({
        method: "GET",
        url: `/v1/boards/${created.json().boardId as string}`,
        headers: { "x-telegram-user-id": "42" },
      });
      expect(fetched.json().entity_schema).toBe(template);
    }

    const unsupported = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { "x-fake-admin": "1" },
      payload: {
        config: {
          ...CONFIG,
          entity_schema: "article_v1",
          source: { chat_id: "-2003", topic_id: null },
        },
      },
    });
    expect(unsupported.statusCode).toBe(422);
  });

  it("versions configuration changes and rejects stale versions", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    const updated = await app.inject({
      method: "PATCH",
      url: `/v1/boards/${boardId}`,
      headers: { "x-fake-admin": "1" },
      payload: { expectedVersion: 1, config: { ...CONFIG, name: "Jobs v2" } },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().version).toBe(2);

    const stale = await app.inject({
      method: "PATCH",
      url: `/v1/boards/${boardId}`,
      headers: { "x-fake-admin": "1" },
      payload: { expectedVersion: 1, config: { ...CONFIG, name: "Jobs v3" } },
    });
    expect(stale.statusCode).toBe(409);

    const fetched = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(fetched.json().version).toBe(2);
    expect(fetched.json().name).toBe("Jobs v2");
  });

  it("updates the link allowlist without changing other board settings", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    const updated = await app.inject({
      method: "PUT",
      url: `/v1/boards/${boardId}/allowed-domains`,
      headers: { "x-fake-admin": "1" },
      payload: { expectedVersion: 1, allowed_domains: ["hh.ru", "avito.ru"] },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toEqual({ version: 2, allowed_domains: ["hh.ru", "avito.ru"] });

    const fetched = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(fetched.json()).toMatchObject({
      name: "Jobs",
      version: 2,
      allowed_domains: ["hh.ru", "avito.ru"],
    });
    expect(fetched.json().publication).toEqual(CONFIG.publication);
  });

  it("guards link allowlist updates", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;

    const forbidden = await app.inject({
      method: "PUT",
      url: `/v1/boards/${boardId}/allowed-domains`,
      payload: { expectedVersion: 1, allowed_domains: ["hh.ru"] },
    });
    expect(forbidden.statusCode).toBe(403);

    const stale = await app.inject({
      method: "PUT",
      url: `/v1/boards/${boardId}/allowed-domains`,
      headers: { "x-fake-admin": "1" },
      payload: { expectedVersion: 99, allowed_domains: ["hh.ru"] },
    });
    expect(stale.statusCode).toBe(409);

    const invalid = await app.inject({
      method: "PUT",
      url: `/v1/boards/${boardId}/allowed-domains`,
      headers: { "x-fake-admin": "1" },
      payload: { expectedVersion: 1, allowed_domains: ["not a domain"] },
    });
    expect(invalid.statusCode).toBe(422);

    const empty = await app.inject({
      method: "PUT",
      url: `/v1/boards/${boardId}/allowed-domains`,
      headers: { "x-fake-admin": "1" },
      payload: { expectedVersion: 1, allowed_domains: [] },
    });
    expect(empty.statusCode).toBe(422);
  });

  it("reports malformed import records without publishing them", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    const response = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/import`,
      headers: { "x-fake-admin": "1" },
      payload: {
        records: [
          { messageId: "not-a-number", sourceDate: "2026-06-01T11:00:00Z", urls: ["https://example.com/x"] },
          { messageId: 20, sourceDate: "not-a-date", urls: ["https://example.com/y"] },
          { messageId: 21, sourceDate: "2026-06-01T11:00:00Z" },
        ],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ read: 3, published: 0, errors: 3 });
  });

  it("exports a versioned bundle without secrets", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      headers: { "x-telegram-bot-api-secret-token": "test-secret" },
      payload: update(),
    });
    const response = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/export`,
      headers: { "x-fake-admin": "1" },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.bundle_schema_version).toBe(1);
    expect(body.publications).toHaveLength(1);
    const secret = (await repo.getBoard(boardId))?.secret;
    expect(secret).toBeTruthy();
    expect(response.body).not.toContain(secret as string);
  });

  it("imports an exported bundle idempotently into another board", async () => {
    const source = await createBoard();
    const sourceId = source.json().boardId as string;
    await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      headers: { "x-telegram-bot-api-secret-token": "test-secret" },
      payload: update(),
    });
    const exported = await app.inject({
      method: "GET",
      url: `/v1/boards/${sourceId}/export`,
      headers: { "x-fake-admin": "1" },
    });
    const bundle = exported.json();

    const target = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { "x-fake-admin": "1" },
      payload: { config: { ...CONFIG, source: { chat_id: "-1002", topic_id: null } } },
    });
    const targetId = target.json().boardId as string;

    const first = await app.inject({
      method: "POST",
      url: `/v1/boards/${targetId}/import-bundle`,
      headers: { "x-fake-admin": "1" },
      payload: bundle,
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().imported).toBe(1);

    const second = await app.inject({
      method: "POST",
      url: `/v1/boards/${targetId}/import-bundle`,
      headers: { "x-fake-admin": "1" },
      payload: bundle,
    });
    expect(second.json()).toMatchObject({ imported: 0, skipped: 1 });

    const listings = await app.inject({
      method: "GET",
      url: `/v1/boards/${targetId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(listings.json().items).toHaveLength(1);
  });

  it("rejects a bundle with an unsupported schema version", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    const response = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/import-bundle`,
      headers: { "x-fake-admin": "1" },
      payload: { bundle_schema_version: 2, publications: [] },
    });
    expect(response.statusCode).toBe(422);
  });

  it("rejects webhook updates with a missing or wrong secret", async () => {
    await createBoard();
    const missing = await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      payload: update(8),
    });
    expect(missing.statusCode).toBe(401);
    const wrong = await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      headers: { "x-telegram-bot-api-secret-token": "wrong" },
      payload: update(8),
    });
    expect(wrong.statusCode).toBe(401);
  });

  it("ingests a webhook and lists it without leaking identity", async () => {
    const board = await createBoard();
    expect(board.statusCode).toBe(201);
    const boardId = board.json().boardId as string;

    const hook = await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      headers: { "x-telegram-bot-api-secret-token": "test-secret" },
      payload: update(),
    });
    expect(hook.statusCode).toBe(200);
    expect(hook.json().duplicate).toBe(false);

    const listings = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(listings.statusCode).toBe(200);
    const body = listings.json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).not.toHaveProperty("authorKey");
    expect(body.items[0]).not.toHaveProperty("messageId");
    expect(body.items[0]).not.toHaveProperty("chatId");
    expect(body.items[0].canonicalUrl).toBe("https://example.com/item");
  });

  it("rejects a members-only catalog without a member identity", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    const response = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
    });
    expect(response.statusCode).toBe(401);
  });

  it("deduplicates a repeated webhook update", async () => {
    await createBoard();
    const headers = { "x-telegram-bot-api-secret-token": "test-secret" };
    await app.inject({ method: "POST", url: "/v1/telegram/webhook/bot", headers, payload: update(5) });
    const second = await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      headers,
      payload: update(5),
    });
    expect(second.json().duplicate).toBe(true);
  });

  it("imports idempotently and skips expired history", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    const records = [
      { messageId: 10, sourceDate: new Date(NOW.getTime() - 60000).toISOString(), authorId: 42, urls: ["https://example.com/a"] },
      { messageId: 11, sourceDate: "2020-01-01T00:00:00Z", authorId: 42, urls: ["https://example.com/b"] },
    ];
    const headers = { "x-fake-admin": "1" };
    const first = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/import`,
      headers,
      payload: { records },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ read: 2, published: 1, expired: 1 });

    const second = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/import`,
      headers,
      payload: { records },
    });
    expect(second.json().duplicates).toBeGreaterThanOrEqual(1);
    expect(second.json().published).toBe(0);
  });

  it("does not spend quota or enqueue notifications for expired history", async () => {
    const board = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { "x-fake-admin": "1" },
      payload: {
        config: {
          ...CONFIG,
          publication: { ...CONFIG.publication, max_active_per_author: 1 },
        },
      },
    });
    const boardId = board.json().boardId as string;
    await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      headers: { "x-telegram-bot-api-secret-token": "test-secret" },
      payload: update(),
    });
    const imported = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/import`,
      headers: { "x-fake-admin": "1" },
      payload: {
        records: [
          { messageId: 50, sourceDate: "2020-01-01T00:00:00Z", authorId: 42, urls: ["https://example.com/old"] },
        ],
      },
    });
    expect(imported.json()).toMatchObject({ published: 0, expired: 1 });

    const listings = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(listings.json().items).toHaveLength(1);
    expect(listings.json().items[0].canonicalUrl).toBe("https://example.com/item");
    expect(await repo.leaseNotification(NOW, 1_000)).toBeNull();
  });

  it("imports records without an author as pending quarantine", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    const imported = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/import`,
      headers: { "x-fake-admin": "1" },
      payload: {
        records: [
          {
            messageId: 60,
            sourceDate: new Date(NOW.getTime() - 60_000).toISOString(),
            urls: ["https://example.com/anonymous"],
          },
        ],
      },
    });
    expect(imported.json()).toMatchObject({ published: 1 });
    const rows = await repo.listOccurrences(boardId, "-1001", 60);
    expect(rows[0]?.authorKey).toBeNull();
    expect(rows[0]?.visibility).toBe("pending");
  });

  it("supports favorites scoped to the board", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      headers: { "x-telegram-bot-api-secret-token": "test-secret" },
      payload: update(),
    });
    const listings = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    const listingId = listings.json().items[0].id as string;

    const add = await app.inject({
      method: "PUT",
      url: `/v1/boards/${boardId}/favorites/${listingId}`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(add.statusCode).toBe(204);

    const favorites = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/favorites`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(favorites.json().items).toHaveLength(1);
  });

  it("lets an administrator hide a listing", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      headers: { "x-telegram-bot-api-secret-token": "test-secret" },
      payload: update(),
    });
    const listings = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    const listingId = listings.json().items[0].id as string;
    const hide = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/listings/${listingId}/hide`,
      headers: { "x-fake-admin": "1" },
    });
    expect(hide.statusCode).toBe(200);
    const after = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(after.json().items).toHaveLength(0);
  });

  it("lists pending publications for administrators and approves them", async () => {
    const board = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { "x-fake-admin": "1" },
      payload: {
        config: {
          ...CONFIG,
          publication: { ...CONFIG.publication, moderation: "manual" },
        },
      },
    });
    const boardId = board.json().boardId as string;
    const imported = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/import-bundle`,
      headers: { "x-fake-admin": "1" },
      payload: {
        bundle_schema_version: 1,
        publications: [
          {
            canonical_url: "https://example.com/pending",
            source_date: new Date(NOW.getTime() - 60_000).toISOString(),
            visibility: "pending",
            source_status: "available",
            entity: { title: "Pending role" },
          },
        ],
      },
    });
    expect(imported.json().imported).toBe(1);

    const denied = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/moderation`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(denied.statusCode).toBe(403);

    const queue = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/moderation`,
      headers: { "x-fake-admin": "1" },
    });
    expect(queue.statusCode).toBe(200);
    expect(queue.json().items).toHaveLength(1);
    const listingId = queue.json().items[0].id as string;

    const catalogBefore = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(catalogBefore.json().items).toHaveLength(0);

    const approved = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/listings/${listingId}/approve`,
      headers: { "x-fake-admin": "1" },
    });
    expect(approved.statusCode).toBe(200);
    expect((await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/moderation`,
      headers: { "x-fake-admin": "1" },
    })).json().items).toHaveLength(0);

    const catalogAfter = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(catalogAfter.json().items).toHaveLength(1);
    expect(catalogAfter.json().items[0].entity.title).toBe("Pending role");
  });

  it("verifies initData and rejects forged input", async () => {
    const now = Math.floor(NOW.getTime() / 1000);
    const fields: Record<string, string> = {
      auth_date: String(now - 30),
      user: JSON.stringify({ id: 42 }),
    };
    const params = new URLSearchParams(fields);
    const pairs: string[] = [];
    for (const [key, value] of params) pairs.push(`${key}=${value}`);
    pairs.sort();
    const secret = createHmac("sha256", "WebAppData").update("123:token").digest();
    const hash = createHmac("sha256", secret).update(pairs.join("\n")).digest("hex");
    params.set("hash", hash);

    const ok = await app.inject({
      method: "POST",
      url: "/v1/auth/telegram",
      payload: { initData: params.toString() },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().userId).toBe(42);

    const forged = await app.inject({
      method: "POST",
      url: "/v1/auth/telegram",
      payload: { initData: "auth_date=1&user=%7B%7D&hash=deadbeef" },
    });
    expect(forged.statusCode).toBe(401);
  });

  it("creates multiple boards for the same chat/topic", async () => {
    const first = await createBoard();
    const second = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { "x-fake-admin": "1" },
      payload: {
        config: { ...CONFIG, name: "Products", entity_schema: "product_v1" },
      },
    });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(first.json().boardId).not.toBe(second.json().boardId);
  });

  it("discovers every accessible board for a source without leaking private fields", async () => {
    const first = await createBoard();
    const second = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { "x-fake-admin": "1" },
      payload: {
        config: { ...CONFIG, name: "Products", entity_schema: "product_v1" },
      },
    });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);

    const response = await app.inject({
      method: "GET",
      url: "/v1/boards?chat_id=-1001",
      headers: { "x-telegram-user-id": "42" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toHaveLength(2);
    expect(response.json().items).toEqual(
      expect.arrayContaining([
        { id: first.json().boardId, name: "Jobs", entity_schema: "vacancy_v1" },
        { id: second.json().boardId, name: "Products", entity_schema: "product_v1" },
      ]),
    );
    expect(response.body).not.toContain("-1001");
    expect(response.body).not.toContain("secret");
    expect(response.body).not.toContain("count");
  });

  it("requires authentication and a source for board discovery", async () => {
    const anonymous = await app.inject({ method: "GET", url: "/v1/boards?chat_id=-1001" });
    expect(anonymous.statusCode).toBe(401);
    const missing = await app.inject({
      method: "GET",
      url: "/v1/boards",
      headers: { "x-telegram-user-id": "42" },
    });
    expect(missing.statusCode).toBe(422);
  });

  it("hides an unknown or inaccessible direct board link", async () => {
    const created = await createBoard();
    const boardId = created.json().boardId as string;
    const anonymous = await app.inject({ method: "GET", url: `/v1/boards/${boardId}` });
    expect(anonymous.statusCode).toBe(404);
    expect(anonymous.json()).toMatchObject({ error: { code: "not_found" } });
    const missing = await app.inject({
      method: "GET",
      url: "/v1/boards/00000000-0000-0000-0000-000000000000",
      headers: { "x-telegram-user-id": "42" },
    });
    expect(missing.statusCode).toBe(404);
  });

  it("rejects invalid and template-incompatible filters", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    const invalidValue = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings?salary_min=abc`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(invalidValue.statusCode).toBe(422);

    const incompatible = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings?price_min=10`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(incompatible.statusCode).toBe(422);
  });

  it("blocks an author and drops their later messages", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    const block = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/blocks`,
      headers: { "x-fake-admin": "1" },
      payload: { telegramUserId: 42 },
    });
    expect(block.statusCode).toBe(204);

    const hook = await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      headers: { "x-telegram-bot-api-secret-token": "test-secret" },
      payload: update(77),
    });
    expect(hook.json().result.inserted).toBe(0);

    const listings = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(listings.json().items).toHaveLength(0);
  });

  it("manages subscriptions with explicit opt-in", async () => {
    const board = await createBoard();
    const boardId = board.json().boardId as string;
    const url = `/v1/boards/${boardId}/subscriptions`;
    const headers = { "x-telegram-user-id": "42" };

    expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);

    const saved = await app.inject({
      method: "POST",
      url,
      headers,
      payload: { filter: { company: "Acme" }, enabled: false },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ enabled: false, filter: { company: "Acme" } });
    const subscriptionId = saved.json().id as string;

    const listed = await app.inject({ method: "GET", url, headers });
    expect(listed.json().items).toHaveLength(1);
    expect(listed.json().items[0].enabled).toBe(false);

    const optedIn = await app.inject({
      method: "POST",
      url,
      headers,
      payload: { filter: { company: "Acme" }, enabled: true },
    });
    expect(optedIn.json()).toMatchObject({ id: subscriptionId, enabled: true });

    const ranged = await app.inject({
      method: "POST",
      url,
      headers,
      payload: { filter: { salary_min: "900" }, enabled: true },
    });
    expect(ranged.json().filter).toEqual({ salary_min: 900 });

    const invalid = await app.inject({
      method: "POST",
      url,
      headers,
      payload: { filter: { unknown: "x" } },
    });
    expect(invalid.statusCode).toBe(422);

    const removed = await app.inject({
      method: "DELETE",
      url: `${url}/${subscriptionId}`,
      headers,
    });
    expect(removed.statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url, headers })).json().items).toHaveLength(0);
  });
});
