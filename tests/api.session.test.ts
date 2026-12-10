import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/api/app.js";
import type { BoardConfig } from "../src/domain/types.js";
import { SqliteRepository } from "../src/storage/sqlite.js";
import type { ChatMemberStatus } from "../src/telegram/api.js";

const NOW = new Date("2026-06-01T12:00:00Z");
const BOT_TOKEN = "123:token";

const CONFIG: BoardConfig = {
  schema_version: 1,
  name: "Session Jobs",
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

function signInitData(fields: Record<string, string>): string {
  const params = new URLSearchParams(fields);
  const pairs: string[] = [];
  for (const [key, value] of params) pairs.push(`${key}=${value}`);
  pairs.sort();
  const secret = createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  params.set("hash", createHmac("sha256", secret).update(pairs.join("\n")).digest("hex"));
  return params.toString();
}

function update(): Record<string, unknown> {
  const url = "https://example.com/session";
  const text = `Role ${url}`;
  return {
    update_id: 1,
    message: {
      message_id: 1,
      date: Math.floor(NOW.getTime() / 1000),
      chat: { id: -1001 },
      from: { id: 42 },
      text,
      entities: [{ type: "url", offset: text.indexOf(url), length: url.length }],
    },
  };
}

describe("session + membership access", () => {
  let app: FastifyInstance;
  let repo: SqliteRepository;
  let readStatus: ChatMemberStatus | null;
  let adminStatus: ChatMemberStatus | null;

  beforeEach(async () => {
    readStatus = "member";
    adminStatus = "administrator";
    repo = new SqliteRepository();
    app = buildApp({
      repo,
      webhookSecret: "test-secret",
      botToken: BOT_TOKEN,
      sessionSecret: "session-secret",
      fakeAuth: false,
      membership: {
        getStatus: async () => readStatus,
        getStatusUncached: async () => adminStatus,
      },
      now: () => NOW,
    });
    await repo.createBoard({ config: CONFIG, secret: "secret", now: NOW.toISOString() });
    await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/bot",
      headers: { "x-telegram-bot-api-secret-token": "test-secret" },
      payload: update(),
    });
  });

  afterEach(async () => {
    await app.close();
    await repo.close();
  });

  async function token(): Promise<string> {
    const response = await app.inject({
      method: "POST",
      url: "/v1/auth/telegram",
      payload: {
        initData: signInitData({
          auth_date: String(Math.floor(NOW.getTime() / 1000) - 10),
          user: JSON.stringify({ id: 42 }),
        }),
      },
    });
    expect(response.statusCode).toBe(200);
    return response.json().token as string;
  }

  it("returns a bearer token from initData", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/auth/telegram",
      payload: {
        initData: signInitData({
          auth_date: String(Math.floor(NOW.getTime() / 1000) - 10),
          user: JSON.stringify({ id: 42 }),
        }),
      },
    });
    expect(response.statusCode).toBe(200);
    expect(typeof response.json().token).toBe("string");
    expect(response.json().expiresAt).toBeTruthy();
  });

  it("allows a member with a bearer token and no dev header", async () => {
    const [board] = await repo.findBoardsByChat("-1001", null);
    const response = await app.inject({
      method: "GET",
      url: `/v1/boards/${board?.id}/listings`,
      headers: { authorization: `Bearer ${await token()}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toHaveLength(1);
  });

  it("denies a non-member via getChatMember", async () => {
    readStatus = "left";
    const [board] = await repo.findBoardsByChat("-1001", null);
    const response = await app.inject({
      method: "GET",
      url: `/v1/boards/${board?.id}/listings`,
      headers: { authorization: `Bearer ${await token()}` },
    });
    expect(response.statusCode).toBe(401);
  });

  it("returns a non-leaking not-found for an inaccessible direct board", async () => {
    readStatus = "left";
    const [board] = await repo.findBoardsByChat("-1001", null);
    const response = await app.inject({
      method: "GET",
      url: `/v1/boards/${board?.id}`,
      headers: { authorization: `Bearer ${await token()}` },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: { code: "not_found", message: "Board not found" },
    });
  });

  it("rejects an invalid bearer token", async () => {
    const [board] = await repo.findBoardsByChat("-1001", null);
    const response = await app.inject({
      method: "GET",
      url: `/v1/boards/${board?.id}/listings`,
      headers: { authorization: "Bearer invalid.token" },
    });
    expect(response.statusCode).toBe(401);
  });

  it("creates a board for verified admins and denies plain members", async () => {
    const bearer = await token();
    const adminConfig = { ...CONFIG, source: { chat_id: "-2002", topic_id: null } };
    const allowed = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { authorization: `Bearer ${bearer}` },
      payload: { config: adminConfig },
    });
    expect(allowed.statusCode).toBe(201);

    adminStatus = "member";
    const denied = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { authorization: `Bearer ${bearer}` },
      payload: { config: { ...CONFIG, source: { chat_id: "-2003", topic_id: null } } },
    });
    expect(denied.statusCode).toBe(403);

    adminStatus = null;
    const revoked = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { authorization: `Bearer ${bearer}` },
      payload: { config: { ...CONFIG, source: { chat_id: "-2004", topic_id: null } } },
    });
    expect(revoked.statusCode).toBe(403);
  });
});
