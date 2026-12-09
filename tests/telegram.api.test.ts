import { describe, expect, it } from "vitest";
import { TelegramApi, TelegramApiError } from "../src/telegram/api.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fakeFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): typeof fetch {
  return (async (input: unknown, init?: RequestInit) =>
    handler(String(input), init)) as unknown as typeof fetch;
}

describe("TelegramApi", () => {
  it("calls getMe with the bot token in the path", async () => {
    let seen = "";
    const api = new TelegramApi({
      token: "123:ABC",
      fetcher: fakeFetch((url) => {
        seen = url;
        return jsonResponse({ ok: true, result: { id: 1, username: "chatlens_bot" } });
      }),
    });
    const me = await api.getMe();
    expect(me.username).toBe("chatlens_bot");
    expect(seen).toBe("https://api.telegram.org/bot123:ABC/getMe");
  });

  it("requests channel_post updates and passes the offset", async () => {
    let body: Record<string, unknown> = {};
    const api = new TelegramApi({
      token: "t",
      fetcher: fakeFetch((_url, init) => {
        body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return jsonResponse({ ok: true, result: [] });
      }),
    });
    await api.getUpdates({ offset: 7, timeout: 0 });
    expect(body["offset"]).toBe(7);
    expect(body["allowed_updates"]).toContain("channel_post");
    expect(body["allowed_updates"]).toContain("edited_channel_post");
  });

  it("registers a webhook with the secret and allowed updates", async () => {
    let body: Record<string, unknown> = {};
    const api = new TelegramApi({
      token: "t",
      fetcher: fakeFetch((_url, init) => {
        body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return jsonResponse({ ok: true, result: true });
      }),
    });
    await expect(api.setWebhook("https://chatlens.example/hook", "secret")).resolves.toBe(true);
    expect(body["url"]).toBe("https://chatlens.example/hook");
    expect(body["secret_token"]).toBe("secret");
    expect(body["allowed_updates"]).toContain("message");
    expect(body["allowed_updates"]).toContain("chat_member");
  });

  it("creates a Stars invoice link without a provider token", async () => {
    let method = "";
    let body: Record<string, unknown> = {};
    const api = new TelegramApi({
      token: "t",
      fetcher: fakeFetch((url, init) => {
        method = url.split("/").at(-1) ?? "";
        body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return jsonResponse({ ok: true, result: "https://t.me/$invoice" });
      }),
    });
    await expect(
      api.createInvoiceLink({
        title: "Board",
        description: "30 days",
        payload: "signed",
        currency: "XTR",
        prices: [{ label: "Board", amount: 100 }],
      }),
    ).resolves.toBe("https://t.me/$invoice");
    expect(method).toBe("createInvoiceLink");
    expect(body).toMatchObject({
      provider_token: "",
      currency: "XTR",
      prices: [{ label: "Board", amount: 100 }],
    });
  });

  it("answers pre-checkout queries", async () => {
    const bodies: Record<string, unknown>[] = [];
    const api = new TelegramApi({
      token: "t",
      fetcher: fakeFetch((_url, init) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return jsonResponse({ ok: true, result: true });
      }),
    });
    await api.answerPreCheckoutQuery("q", true);
    await api.answerPreCheckoutQuery("q", false, "bad amount");
    expect(bodies[0]).toEqual({ pre_checkout_query_id: "q", ok: true });
    expect(bodies[1]).toEqual({
      pre_checkout_query_id: "q",
      ok: false,
      error_message: "bad amount",
    });
  });

  it("refunds a Stars payment by charge id", async () => {
    let body: Record<string, unknown> = {};
    const api = new TelegramApi({
      token: "t",
      fetcher: fakeFetch((_url, init) => {
        body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return jsonResponse({ ok: true, result: true });
      }),
    });
    await expect(api.refundStarPayment(42, "charge-1")).resolves.toBe(true);
    expect(body).toEqual({ user_id: 42, telegram_payment_charge_id: "charge-1" });
  });

  it("throws TelegramApiError on an error envelope", async () => {
    const api = new TelegramApi({
      token: "t",
      fetcher: fakeFetch(() => jsonResponse({ ok: false, description: "Unauthorized" }, 401)),
    });
    await expect(api.getChatMember("-1001", 42)).rejects.toBeInstanceOf(TelegramApiError);
  });
});
