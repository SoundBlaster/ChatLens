import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/api/app.js";
import { createBillingService } from "../src/services/billing.js";
import { createInvoicePayload } from "../src/domain/billing.js";
import { SqliteRepository } from "../src/storage/sqlite.js";

const NOW = new Date("2026-06-01T12:00:00Z");
const SECRET = "billing-api-secret";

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

describe("billing API", () => {
  let app: FastifyInstance;
  let repo: SqliteRepository;
  const answers: unknown[][] = [];

  afterEach(async () => {
    await app.close();
    await repo.close();
  });

  async function setup(withBilling = true, enforce = true) {
    repo = new SqliteRepository();
    const api = {
      createInvoiceLink: async () => "https://t.me/$invoice",
      answerPreCheckoutQuery: async (...args: unknown[]) => {
        answers.push(args);
        return true;
      },
    };
    const billing = withBilling
      ? createBillingService({
          repo,
          api,
          settings: {
            priceStars: 100,
            invoiceTtlSeconds: 3600,
            secret: SECRET,
            title: "ChatLens Board",
            description: "Доступ к доске {board}",
            enforce,
          },
          now: () => NOW,
        })
      : undefined;
    app = buildApp({
      repo,
      webhookSecret: "test-secret",
      now: () => NOW,
      ...(billing ? { billing } : {}),
    });
    const created = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { "x-fake-admin": "1" },
      payload: { config: CONFIG },
    });
    return { boardId: created.json().boardId as string, billing };
  }

  it("does not expose billing routes when billing is disabled", async () => {
    const { boardId } = await setup(false);
    const response = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/billing`,
      headers: { "x-fake-admin": "1" },
    });
    expect(response.statusCode).toBe(404);
  });

  it("filters source discovery to boards the caller can access", async () => {
    const { boardId } = await setup();
    const second = await app.inject({
      method: "POST",
      url: "/v1/boards",
      headers: { "x-fake-admin": "1" },
      payload: { config: { ...CONFIG, name: "Inactive board" } },
    });
    expect(second.statusCode).toBe(201);
    await repo.recordPayment({
      boardId,
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: "discovery-active",
      providerPaymentChargeId: null,
      now: NOW,
    });

    const response = await app.inject({
      method: "GET",
      url: "/v1/boards?chat_id=-1001",
      headers: { "x-telegram-user-id": "42" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toEqual([
      { id: boardId, name: "Jobs", entity_schema: "vacancy_v1" },
    ]);
    expect(response.body).not.toContain(second.json().boardId);
    expect(response.body).not.toContain("-1001");
  });

  it("returns status and a signed invoice to the administrator", async () => {
    const { boardId } = await setup();
    const status = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/billing`,
      headers: { "x-fake-admin": "1" },
    });
    expect(status.json()).toMatchObject({
      active: false,
      enforced: true,
      price_stars: 100,
      currency: "XTR",
    });
    const invoice = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/billing/invoice`,
      headers: { "x-fake-admin": "1", "x-telegram-user-id": "42" },
    });
    expect(invoice.statusCode).toBe(201);
    expect(invoice.json()).toMatchObject({ invoice_link: "https://t.me/$invoice", amount: 100 });
    const afterInvoice = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/billing`,
      headers: { "x-fake-admin": "1" },
    });
    expect(afterInvoice.json()).toMatchObject({ active: false, expires_at: null });
    const denied = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/billing/invoice`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(denied.statusCode).toBe(403);
  });

  it("makes an expired board read-only for the administrator and closed for members", async () => {
    const { boardId } = await setup();
    const old = new Date("2026-04-01T12:00:00Z");
    await repo.recordPayment({
      boardId,
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: "old-charge",
      providerPaymentChargeId: null,
      now: old,
    });
    const member = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(member.statusCode).toBe(401);
    const admin = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-fake-admin": "1", "x-telegram-user-id": "42" },
    });
    expect(admin.statusCode).toBe(200);
    const write = await app.inject({
      method: "PATCH",
      url: `/v1/boards/${boardId}`,
      headers: { "x-fake-admin": "1" },
      payload: { expectedVersion: 1, config: CONFIG },
    });
    expect(write.statusCode).toBe(403);
    const favorite = await app.inject({
      method: "PUT",
      url: `/v1/boards/${boardId}/favorites/listing-1`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(favorite.statusCode).toBe(401);
    const invoice = await app.inject({
      method: "POST",
      url: `/v1/boards/${boardId}/billing/invoice`,
      headers: { "x-fake-admin": "1", "x-telegram-user-id": "42" },
    });
    expect(invoice.statusCode).toBe(201);
  });

  it("does not block testing while enforcement is disabled", async () => {
    const { boardId } = await setup(true, false);
    const status = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/billing`,
      headers: { "x-fake-admin": "1" },
    });
    expect(status.json()).toMatchObject({ active: false, enforced: false });
    const member = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(member.statusCode).toBe(200);
    const write = await app.inject({
      method: "PATCH",
      url: `/v1/boards/${boardId}`,
      headers: { "x-fake-admin": "1" },
      payload: { expectedVersion: 1, config: CONFIG },
    });
    expect(write.statusCode).toBe(200);
  });

  it("allows member reads and admin writes while the entitlement is active", async () => {
    const { boardId } = await setup();
    await repo.recordPayment({
      boardId,
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: "active-charge",
      providerPaymentChargeId: null,
      now: NOW,
    });
    const member = await app.inject({
      method: "GET",
      url: `/v1/boards/${boardId}/listings`,
      headers: { "x-telegram-user-id": "42" },
    });
    expect(member.statusCode).toBe(200);
    const write = await app.inject({
      method: "PATCH",
      url: `/v1/boards/${boardId}`,
      headers: { "x-fake-admin": "1" },
      payload: { expectedVersion: 1, config: CONFIG },
    });
    expect(write.statusCode).toBe(200);
  });

  it("routes pre-checkout queries to the billing service", async () => {
    const { boardId } = await setup();
    const payload = createInvoicePayload({
      boardId,
      payerId: "42",
      amount: 100,
      secret: SECRET,
      now: NOW,
      ttlSeconds: 3600,
    });
    const response = await app.inject({
      method: "POST",
      url: "/v1/telegram/webhook/default",
      headers: { "x-telegram-bot-api-secret-token": "test-secret" },
      payload: {
        update_id: 7,
        pre_checkout_query: {
          id: "query-7",
          from: { id: 42 },
          currency: "XTR",
          total_amount: 100,
          invoice_payload: payload,
        },
      },
    });
    expect(response.statusCode).toBe(200);
    expect(answers.at(-1)).toEqual(["query-7", true]);
  });
});
