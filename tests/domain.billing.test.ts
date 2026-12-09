import { describe, expect, it } from "vitest";
import {
  BILLING_PERIOD_DAYS,
  createInvoicePayload,
  InvoicePayloadError,
  isEntitlementActive,
  nextBillingExpiry,
  verifyInvoicePayload,
} from "../src/domain/billing.js";

const NOW = new Date("2026-06-01T12:00:00Z");
const BOARD = "c9544a05-5646-483d-8162-10e614df5d96";
const SECRET = "billing-secret";

function payload(overrides: Partial<Parameters<typeof createInvoicePayload>[0]> = {}): string {
  return createInvoicePayload({
    boardId: BOARD,
    payerId: "42",
    amount: 100,
    secret: SECRET,
    now: NOW,
    ttlSeconds: 900,
    ...overrides,
  });
}

describe("billing domain", () => {
  it("round-trips a signed invoice payload", () => {
    const verified = verifyInvoicePayload(payload(), SECRET, NOW);
    expect(verified).toMatchObject({ boardId: BOARD, payerId: "42", amount: 100 });
    expect(verified.expiresAt.getTime()).toBe(NOW.getTime() + 900_000);
  });

  it("rejects tampering, a foreign secret and expired payloads", () => {
    const valid = payload();
    const tampered = valid.replace(".100.", ".101.");
    expect(() => verifyInvoicePayload(tampered, SECRET, NOW)).toThrow(InvoicePayloadError);
    expect(() => verifyInvoicePayload(valid, "other", NOW)).toThrow(InvoicePayloadError);
    expect(() =>
      verifyInvoicePayload(valid, SECRET, new Date(NOW.getTime() + 900_000)),
    ).toThrow("expired");
  });

  it("keeps the Telegram payload within 128 bytes", () => {
    expect(Buffer.byteLength(payload(), "utf8")).toBeLessThanOrEqual(128);
  });

  it("treats the exact expiration instant as inactive", () => {
    const expires = new Date(NOW.getTime() + 1000).toISOString();
    expect(isEntitlementActive(expires, NOW)).toBe(true);
    expect(isEntitlementActive(expires, new Date(NOW.getTime() + 1000))).toBe(false);
    expect(isEntitlementActive(null, NOW)).toBe(false);
  });

  it("extends an active entitlement and starts a new one after expiry", () => {
    const active = new Date(NOW.getTime() + 10 * 24 * 60 * 60 * 1000).toISOString();
    expect(nextBillingExpiry(active, NOW)).toBe(
      new Date(Date.parse(active) + BILLING_PERIOD_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    );
    const expired = new Date(NOW.getTime() - 1000).toISOString();
    expect(nextBillingExpiry(expired, NOW)).toBe(
      new Date(NOW.getTime() + BILLING_PERIOD_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    );
  });
});
