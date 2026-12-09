import type { Board, TelegramUpdate } from "../domain/types.js";
import {
  BILLING_CURRENCY,
  BILLING_PERIOD_DAYS,
  createInvoicePayload,
  InvoicePayloadError,
  isEntitlementActive,
  verifyInvoicePayload,
} from "../domain/billing.js";
import type { Repository } from "../storage/repository.js";
import type { TelegramApi } from "../telegram/api.js";

export interface BillingSettings {
  priceStars: number;
  invoiceTtlSeconds: number;
  secret: string;
  title: string;
  description: string;
  enforce?: boolean;
}

export interface BillingServiceOptions {
  repo: Repository;
  api: Pick<TelegramApi, "createInvoiceLink" | "answerPreCheckoutQuery">;
  settings: BillingSettings;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface InvoiceResult {
  invoiceLink: string;
  amount: number;
  currency: string;
  payloadExpiresAt: string;
}

export type BillingUpdateOutcome = "handled" | "ignored";

export function loadBillingSettings(env: NodeJS.ProcessEnv): BillingSettings | null {
  if (env["BILLING_ENABLED"] !== "1") return null;
  const priceStars = Number(env["BILLING_PRICE_STARS"] ?? "");
  if (!Number.isSafeInteger(priceStars) || priceStars < 1) {
    throw new Error("BILLING_PRICE_STARS must be a positive integer when billing is enabled");
  }
  const secret = env["BILLING_SECRET"] ?? "";
  if (!secret) {
    throw new Error("BILLING_SECRET is required when billing is enabled");
  }
  const ttl = Number(env["BILLING_INVOICE_TTL_SECONDS"] ?? 2_592_000);
  if (!Number.isSafeInteger(ttl) || ttl < 60) {
    throw new Error("BILLING_INVOICE_TTL_SECONDS must be at least 60 seconds");
  }
  return {
    priceStars,
    invoiceTtlSeconds: ttl,
    secret,
    title: env["BILLING_PRODUCT_TITLE"] ?? "ChatLens Board",
    description:
      env["BILLING_PRODUCT_DESCRIPTION"] ?? `Доступ к доске на ${BILLING_PERIOD_DAYS} дней`,
    enforce: env["BILLING_ENFORCE"] === "1",
  };
}

export function createBillingService(options: BillingServiceOptions) {
  const { repo, api, settings } = options;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => undefined);

  async function createInvoice(board: Board, payerId: string): Promise<InvoiceResult> {
    const at = now();
    const payload = createInvoicePayload({
      boardId: board.id,
      payerId,
      amount: settings.priceStars,
      secret: settings.secret,
      now: at,
      ttlSeconds: settings.invoiceTtlSeconds,
    });
    const description = settings.description.replace("{board}", board.config.name).slice(0, 255);
    const invoiceLink = await api.createInvoiceLink({
      title: settings.title.slice(0, 32),
      description,
      payload,
      currency: BILLING_CURRENCY,
      prices: [{ label: settings.title.slice(0, 32), amount: settings.priceStars }],
    });
    return {
      invoiceLink,
      amount: settings.priceStars,
      currency: BILLING_CURRENCY,
      payloadExpiresAt: new Date(at.getTime() + settings.invoiceTtlSeconds * 1000).toISOString(),
    };
  }

  async function verifyPayment(
    payload: string,
    payerId: string | number,
    amount: number,
    currency: string,
    now: Date,
  ): Promise<{ boardId: string; error: string | null }> {
    let verified;
    try {
      verified = verifyInvoicePayload(payload, settings.secret, now);
    } catch (error) {
      return {
        boardId: "",
        error: error instanceof InvoicePayloadError ? error.message : "invalid invoice payload",
      };
    }
    if (verified.payerId !== String(payerId)) {
      return { boardId: verified.boardId, error: "payment payer does not match the invoice" };
    }
    if (currency !== BILLING_CURRENCY || amount !== verified.amount) {
      return { boardId: verified.boardId, error: "payment amount or currency does not match" };
    }
    if (!(await repo.getBoard(verified.boardId))) {
      return { boardId: verified.boardId, error: "board not found" };
    }
    return { boardId: verified.boardId, error: null };
  }

  async function handleUpdate(update: TelegramUpdate, now: Date): Promise<BillingUpdateOutcome> {
    const query = update.pre_checkout_query;
    if (query) {
      const checked = await verifyPayment(
        query.invoice_payload,
        query.from.id,
        query.total_amount,
        query.currency,
        now,
      );
      if (checked.error) {
        log(`billing pre_checkout rejected: ${checked.error}`);
        await api.answerPreCheckoutQuery(query.id, false, checked.error);
      } else {
        await api.answerPreCheckoutQuery(query.id, true);
      }
      return "handled";
    }

    const payment = update.message?.successful_payment;
    if (!payment) return "ignored";
    const payer = update.message?.from?.id;
    if (payer === undefined) {
      log("billing payment rejected: missing payer");
      return "handled";
    }
    const checked = await verifyPayment(
      payment.invoice_payload,
      payer,
      payment.total_amount,
      payment.currency,
      now,
    );
    if (checked.error) {
      log(`billing payment rejected: ${checked.error}`);
      return "handled";
    }
    if (!payment.telegram_payment_charge_id) {
      log("billing payment rejected: missing telegram_payment_charge_id");
      return "handled";
    }
    const result = await repo.recordPayment({
      boardId: checked.boardId,
      telegramUserId: String(payer),
      amount: payment.total_amount,
      currency: payment.currency,
      telegramPaymentChargeId: payment.telegram_payment_charge_id,
      providerPaymentChargeId: payment.provider_payment_charge_id ?? null,
      reportedExpiresAt: payment.subscription_expiration_date
        ? new Date(payment.subscription_expiration_date * 1000).toISOString()
        : null,
      now,
    });
    log(
      result.status === "recorded"
        ? `billing payment recorded: ${payment.telegram_payment_charge_id}`
        : `billing payment ${result.status}: ${payment.telegram_payment_charge_id}`,
    );
    return "handled";
  }

  return {
    enforced: settings.enforce === true,
    createInvoice,
    handleUpdate,
    isActive: (board: Board, at = now()): boolean => isEntitlementActive(board.billingExpiresAt, at),
    status: (board: Board, at = now()) => ({
      active: isEntitlementActive(board.billingExpiresAt, at),
      enforced: settings.enforce === true,
      expiresAt: board.billingExpiresAt,
      priceStars: settings.priceStars,
      currency: BILLING_CURRENCY,
      periodDays: BILLING_PERIOD_DAYS,
    }),
  };
}

export type BillingService = ReturnType<typeof createBillingService>;
