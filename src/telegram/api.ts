import type { TelegramUpdate } from "../domain/types.js";

export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    message: string,
  ) {
    super(`${method}: ${message}`);
    this.name = "TelegramApiError";
  }
}

export interface TelegramBotInfo {
  id: number;
  username: string;
  first_name?: string;
}

export type ChatMemberStatus =
  | "creator"
  | "administrator"
  | "member"
  | "restricted"
  | "left"
  | "kicked";

export interface ChatMember {
  status: ChatMemberStatus;
  user?: { id: number; username?: string };
  is_member?: boolean;
}

export interface TelegramApiOptions {
  token: string;
  baseUrl?: string;
  fetcher?: typeof fetch;
}

const ALLOWED_UPDATES = [
  "message",
  "edited_message",
  "channel_post",
  "edited_channel_post",
  "chat_member",
  "pre_checkout_query",
];

export class TelegramApi {
  private readonly baseUrl: string;
  private readonly fetcher: typeof fetch;

  constructor(options: TelegramApiOptions) {
    this.baseUrl = `${options.baseUrl ?? "https://api.telegram.org"}/bot${options.token}/`;
    this.fetcher = options.fetcher ?? fetch;
  }

  async call<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    const init: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
    };
    if (params) init.body = JSON.stringify(params);
    const response = await this.fetcher(`${this.baseUrl}${method}`, init);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new TelegramApiError(method, `HTTP ${response.status}`);
    }
    const envelope = body as { ok?: boolean; result?: unknown; description?: string };
    if (envelope.ok !== true) {
      throw new TelegramApiError(method, envelope.description ?? `HTTP ${response.status}`);
    }
    return envelope.result as T;
  }

  getMe(): Promise<TelegramBotInfo> {
    return this.call<TelegramBotInfo>("getMe");
  }

  getUpdates(args: { offset?: number; timeout?: number } = {}): Promise<TelegramUpdate[]> {
    return this.call<TelegramUpdate[]>("getUpdates", {
      ...(args.offset ? { offset: args.offset } : {}),
      timeout: args.timeout ?? 0,
      allowed_updates: ALLOWED_UPDATES,
    });
  }

  getChatMember(chatId: string, userId: string | number): Promise<ChatMember> {
    return this.call<ChatMember>("getChatMember", { chat_id: chatId, user_id: userId });
  }

  sendMessage(chatId: string | number, text: string): Promise<{ message_id: number }> {
    return this.call<{ message_id: number }>("sendMessage", { chat_id: chatId, text });
  }

  createInvoiceLink(input: {
    title: string;
    description: string;
    payload: string;
    currency: string;
    prices: Array<{ label: string; amount: number }>;
  }): Promise<string> {
    return this.call<string>("createInvoiceLink", {
      title: input.title,
      description: input.description,
      payload: input.payload,
      provider_token: "",
      currency: input.currency,
      prices: input.prices,
    });
  }

  answerPreCheckoutQuery(
    preCheckoutQueryId: string,
    ok: boolean,
    errorMessage?: string,
  ): Promise<boolean> {
    return this.call<boolean>("answerPreCheckoutQuery", {
      pre_checkout_query_id: preCheckoutQueryId,
      ok,
      ...(ok ? {} : { error_message: errorMessage ?? "Payment cannot be processed" }),
    });
  }

  refundStarPayment(userId: string | number, telegramPaymentChargeId: string): Promise<boolean> {
    return this.call<boolean>("refundStarPayment", {
      user_id: userId,
      telegram_payment_charge_id: telegramPaymentChargeId,
    });
  }

  setWebhook(url: string, secretToken: string): Promise<boolean> {
    return this.call<boolean>("setWebhook", {
      url,
      secret_token: secretToken,
      allowed_updates: ALLOWED_UPDATES,
    });
  }

  deleteWebhook(): Promise<boolean> {
    return this.call<boolean>("deleteWebhook");
  }
}
