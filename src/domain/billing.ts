import { createHmac, timingSafeEqual } from "node:crypto";

export const BILLING_CURRENCY = "XTR";
export const BILLING_PERIOD_DAYS = 30;
export const INVOICE_PAYLOAD_VERSION = "v1";
export const MAX_INVOICE_PAYLOAD_BYTES = 128;

export interface InvoicePayload {
  boardId: string;
  payerId: string;
  amount: number;
  expiresAt: Date;
}

export interface CreateInvoicePayloadInput {
  boardId: string;
  payerId: string;
  amount: number;
  secret: string;
  now: Date;
  ttlSeconds: number;
}

export class InvoicePayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvoicePayloadError";
  }
}

function sign(value: string, secret: string): string {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

function assertInput(boardId: string, payerId: string, amount: number): void {
  if (!boardId || boardId.includes(".")) {
    throw new InvoicePayloadError("boardId must be non-empty and contain no dots");
  }
  if (!/^\d+$/.test(payerId)) {
    throw new InvoicePayloadError("payerId must be a numeric Telegram user id");
  }
  if (!Number.isSafeInteger(amount) || amount < 1) {
    throw new InvoicePayloadError("amount must be a positive integer");
  }
}

export function createInvoicePayload(input: CreateInvoicePayloadInput): string {
  if (!input.secret) throw new InvoicePayloadError("billing secret is required");
  assertInput(input.boardId, input.payerId, input.amount);
  if (!Number.isInteger(input.ttlSeconds) || input.ttlSeconds < 1) {
    throw new InvoicePayloadError("ttlSeconds must be a positive integer");
  }
  const expires = Math.floor(input.now.getTime() / 1000) + input.ttlSeconds;
  const unsigned = [
    INVOICE_PAYLOAD_VERSION,
    input.boardId,
    input.payerId,
    String(input.amount),
    String(expires),
  ].join(".");
  const payload = `${unsigned}.${sign(unsigned, input.secret)}`;
  if (Buffer.byteLength(payload, "utf8") > MAX_INVOICE_PAYLOAD_BYTES) {
    throw new InvoicePayloadError("invoice payload exceeds 128 bytes");
  }
  return payload;
}

export function verifyInvoicePayload(
  payload: string,
  secret: string,
  now: Date,
): InvoicePayload {
  if (!secret) throw new InvoicePayloadError("billing secret is required");
  const parts = payload.split(".");
  if (parts.length !== 6 || parts[0] !== INVOICE_PAYLOAD_VERSION) {
    throw new InvoicePayloadError("invalid invoice payload");
  }
  const [, boardId, payerId, amountRaw, expiresRaw, signature] = parts as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const unsigned = parts.slice(0, 5).join(".");
  const expected = sign(unsigned, secret);
  const actualBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (
    actualBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    throw new InvoicePayloadError("invoice payload signature mismatch");
  }
  const amount = Number(amountRaw);
  const expires = Number(expiresRaw);
  try {
    assertInput(boardId, payerId, amount);
  } catch (error) {
    throw new InvoicePayloadError(error instanceof Error ? error.message : "invalid payload");
  }
  if (!Number.isSafeInteger(expires) || expires < 1) {
    throw new InvoicePayloadError("invalid payload expiry");
  }
  if (expires <= Math.floor(now.getTime() / 1000)) {
    throw new InvoicePayloadError("invoice payload expired");
  }
  return {
    boardId,
    payerId,
    amount,
    expiresAt: new Date(expires * 1000),
  };
}

export function isEntitlementActive(expiresAt: string | null, now: Date): boolean {
  if (!expiresAt) return false;
  const expires = Date.parse(expiresAt);
  return Number.isFinite(expires) && now.getTime() < expires;
}

export function nextBillingExpiry(
  currentExpiresAt: string | null,
  now: Date,
  periodDays = BILLING_PERIOD_DAYS,
): string {
  if (!Number.isFinite(periodDays) || periodDays < 1) {
    throw new Error("billing period must be a positive number of days");
  }
  const current = currentExpiresAt ? Date.parse(currentExpiresAt) : Number.NaN;
  const base = Number.isFinite(current) && current > now.getTime() ? current : now.getTime();
  return new Date(base + periodDays * 24 * 60 * 60 * 1000).toISOString();
}
