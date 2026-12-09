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

  it("throws TelegramApiError on an error envelope", async () => {
    const api = new TelegramApi({
      token: "t",
      fetcher: fakeFetch(() => jsonResponse({ ok: false, description: "Unauthorized" }, 401)),
    });
    await expect(api.getChatMember("-1001", 42)).rejects.toBeInstanceOf(TelegramApiError);
  });
});
