import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/api/app.js";
import { FixedWindowRateLimiter } from "../src/rate-limit.js";
import { SqliteRepository } from "../src/storage/sqlite.js";

const NOW = new Date("2026-06-01T12:00:00Z");
const BOT_TOKEN = "123:token";

const CONFIG = {
  schema_version: 1,
  name: "Rate limits",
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

function signInitData(authDateSeconds: number): string {
  const secret = createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const params = new URLSearchParams();
  params.set("auth_date", String(authDateSeconds));
  params.set("user", JSON.stringify({ id: 42, first_name: "Test" }));
  const pairs = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  params.set("hash", createHmac("sha256", secret).update(pairs).digest("hex"));
  return params.toString();
}

describe("API rate limits", () => {
  let app: FastifyInstance;
  let repo: SqliteRepository;
  let clock: number;
  let boardId: string;

  beforeEach(async () => {
    clock = NOW.getTime();
    repo = new SqliteRepository();
    app = buildApp({
      repo,
      webhookSecret: "test-secret",
      botToken: BOT_TOKEN,
      now: () => new Date(clock),
      rateLimiter: new FixedWindowRateLimiter(() => clock),
      rateLimit: {
        auth: { limit: 2, windowMs: 60_000 },
        import: { limit: 2, windowMs: 60_000 },
      },
    });
    const created = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { "x-fake-admin": "1" },
      payload: { config: CONFIG },
    });
    boardId = created.json().boardId as string;
  });

  afterEach(async () => {
    await app.close();
    await repo.close();
  });

  it("returns 429 with Retry-After when import is exhausted", async () => {
    const request = () =>
      app.inject({
        method: "POST",
        url: `/v1/boards/${boardId}/import`,
        headers: { "x-fake-admin": "1", "x-telegram-user-id": "42" },
        payload: { records: [] },
      });

    expect((await request()).statusCode).toBe(200);
    expect((await request()).statusCode).toBe(200);
    const limited = await request();
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: { code: "rate_limited" } });
    expect(limited.headers["retry-after"]).toBe("60");

    clock += 60_000;
    expect((await request()).statusCode).toBe(200);
  });

  it("limits repeated auth exchanges per Telegram user", async () => {
    const request = () =>
      app.inject({
        method: "POST",
        url: "/v1/auth/telegram",
        payload: { initData: signInitData(Math.floor(clock / 1000)) },
      });

    expect((await request()).statusCode).toBe(200);
    expect((await request()).statusCode).toBe(200);
    const limited = await request();
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: { code: "rate_limited" } });
    expect(limited.headers["retry-after"]).toBe("60");
  });
});
