import { describe, expect, it } from "vitest";
import type { Board, BoardConfig, TelegramUpdate } from "../src/domain/types.js";
import { createInvoicePayload, verifyInvoicePayload } from "../src/domain/billing.js";
import { createBillingService, loadBillingSettings } from "../src/services/billing.js";
import { SqliteRepository } from "../src/storage/sqlite.js";

const NOW = new Date("2026-06-01T12:00:00Z");
const SECRET = "billing-test-secret";

function config(): BoardConfig {
  return {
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
}

async function setup() {
  const repo = new SqliteRepository();
  const board = await repo.createBoard({ config: config(), secret: "board-secret", now: NOW.toISOString() });
  const calls: { paid: unknown[]; answers: unknown[][] } = { paid: [], answers: [] };
  const api = {
    createInvoiceLink: async (input: unknown) => {
      calls.paid.push(input);
      return "https://t.me/$invoice";
    },
    answerPreCheckoutQuery: async (...args: unknown[]) => {
      calls.answers.push(args);
      return true;
    },
  };
  const service = createBillingService({
    repo,
    api,
    settings: {
      priceStars: 100,
      invoiceTtlSeconds: 3600,
      secret: SECRET,
      title: "ChatLens Board",
      description: "Доступ к доске {board}",
    },
    now: () => NOW,
  });
  return { repo, board, service, calls };
}

function preCheckout(payload: string, payer = 42, amount = 100): TelegramUpdate {
  return {
    update_id: 1,
    pre_checkout_query: {
      id: "query-1",
      from: { id: payer },
      currency: "XTR",
      total_amount: amount,
      invoice_payload: payload,
    },
  };
}

function successfulPayment(
  payload: string,
  charge = "charge-1",
  payer = 42,
  amount = 100,
): TelegramUpdate {
  return {
    update_id: 2,
    message: {
      message_id: 10,
      date: Math.floor(NOW.getTime() / 1000),
      chat: { id: -1001 },
      from: { id: payer },
      successful_payment: {
        currency: "XTR",
        total_amount: amount,
        invoice_payload: payload,
        telegram_payment_charge_id: charge,
        provider_payment_charge_id: "provider-1",
      },
    },
  };
}

describe("billing settings", () => {
  it("is disabled unless explicitly enabled", () => {
    expect(loadBillingSettings({})).toBeNull();
  });

  it("rejects invalid configuration", () => {
    expect(() => loadBillingSettings({ BILLING_ENABLED: "1" })).toThrow("BILLING_PRICE_STARS");
    expect(() =>
      loadBillingSettings({ BILLING_ENABLED: "1", BILLING_PRICE_STARS: "100" }),
    ).toThrow("BILLING_SECRET");
    expect(() =>
      loadBillingSettings({
        BILLING_ENABLED: "1",
        BILLING_PRICE_STARS: "100",
        BILLING_SECRET: "secret",
        BILLING_INVOICE_TTL_SECONDS: "10",
      }),
    ).toThrow("BILLING_INVOICE_TTL_SECONDS");
  });

  it("loads a valid configuration", () => {
    expect(
      loadBillingSettings({
        BILLING_ENABLED: "1",
        BILLING_PRICE_STARS: "100",
        BILLING_SECRET: "secret",
      }),
    ).toMatchObject({
      priceStars: 100,
      secret: "secret",
      invoiceTtlSeconds: 2_592_000,
      enforce: false,
    });
    expect(
      loadBillingSettings({
        BILLING_ENABLED: "1",
        BILLING_PRICE_STARS: "100",
        BILLING_SECRET: "secret",
        BILLING_ENFORCE: "1",
      })?.enforce,
    ).toBe(true);
  });
});

describe("billing service", () => {
  it("creates a signed invoice bound to the board, payer and amount", async () => {
    const { board, service, calls } = await setup();
    const invoice = await service.createInvoice(board, "42");
    expect(invoice.invoiceLink).toBe("https://t.me/$invoice");
    expect(invoice.amount).toBe(100);
    const input = calls.paid[0] as { payload: string; currency: string; prices: unknown[] };
    expect(input.currency).toBe("XTR");
    expect(input.prices).toEqual([{ label: "ChatLens Board", amount: 100 }]);
    expect(verifyInvoicePayload(input.payload, SECRET, NOW)).toMatchObject({
      boardId: board.id,
      payerId: "42",
      amount: 100,
    });
  });

  it("answers a valid pre-checkout query", async () => {
    const { board, service, calls } = await setup();
    const payload = createInvoicePayload({
      boardId: board.id,
      payerId: "42",
      amount: 100,
      secret: SECRET,
      now: NOW,
      ttlSeconds: 3600,
    });
    await expect(service.handleUpdate(preCheckout(payload), NOW)).resolves.toBe("handled");
    expect(calls.answers[0]).toEqual(["query-1", true]);
  });

  it("rejects a pre-checkout query with the wrong payer or amount", async () => {
    const { board, service, calls } = await setup();
    const payload = createInvoicePayload({
      boardId: board.id,
      payerId: "42",
      amount: 100,
      secret: SECRET,
      now: NOW,
      ttlSeconds: 3600,
    });
    await service.handleUpdate(preCheckout(payload, 43), NOW);
    await service.handleUpdate(preCheckout(payload, 42, 99), NOW);
    expect(calls.answers).toEqual([
      ["query-1", false, "payment payer does not match the invoice"],
      ["query-1", false, "payment amount or currency does not match"],
    ]);
  });

  it("records a valid successful payment and ignores a wrong amount", async () => {
    const { repo, board, service } = await setup();
    const payload = createInvoicePayload({
      boardId: board.id,
      payerId: "42",
      amount: 100,
      secret: SECRET,
      now: NOW,
      ttlSeconds: 3600,
    });
    await service.handleUpdate(successfulPayment(payload, "ignored", 42, 99), NOW);
    expect(await repo.getBoard(board.id)).toMatchObject({ billingState: "inactive", billingExpiresAt: null });

    await service.handleUpdate(successfulPayment(payload), NOW);
    const paid = await repo.getBoard(board.id);
    expect(paid?.billingState).toBe("active");
    expect(paid?.billingExpiresAt).toBe("2026-07-01T12:00:00.000Z");
    expect(await repo.listPayments(board.id)).toHaveLength(1);
  });

  it("uses the reported subscription expiration when Telegram provides one", async () => {
    const { repo, board, service } = await setup();
    const payload = createInvoicePayload({
      boardId: board.id,
      payerId: "42",
      amount: 100,
      secret: SECRET,
      now: NOW,
      ttlSeconds: 3600,
    });
    const update = successfulPayment(payload);
    update.message!.successful_payment!.subscription_expiration_date =
      Math.floor(new Date("2026-08-15T00:00:00Z").getTime() / 1000);
    await service.handleUpdate(update, NOW);
    expect((await repo.getBoard(board.id))?.billingExpiresAt).toBe("2026-08-15T00:00:00.000Z");
  });

  it("does not extend an entitlement twice for a replayed charge", async () => {
    const { repo, board, service } = await setup();
    const payload = createInvoicePayload({
      boardId: board.id,
      payerId: "42",
      amount: 100,
      secret: SECRET,
      now: NOW,
      ttlSeconds: 3600,
    });
    await service.handleUpdate(successfulPayment(payload), NOW);
    const first = await repo.getBoard(board.id);
    await service.handleUpdate(successfulPayment(payload), NOW);
    const second = await repo.getBoard(board.id);
    expect(second?.billingExpiresAt).toBe(first?.billingExpiresAt);
    expect(await repo.listPayments(board.id)).toHaveLength(1);
  });
});
