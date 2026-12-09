import { describe, expect, it } from "vitest";
import { configureTelegramWebhook } from "../src/telegram/webhook-setup.js";

function fakeApi(): {
  calls: Array<{ url: string; secret: string }>;
  setWebhook: (url: string, secret: string) => Promise<boolean>;
} {
  const calls: Array<{ url: string; secret: string }> = [];
  return {
    calls,
    setWebhook: async (url, secret) => {
      calls.push({ url, secret });
      return true;
    },
  };
}

describe("Telegram webhook setup", () => {
  it("does nothing outside webhook mode", async () => {
    const api = fakeApi();
    await expect(
      configureTelegramWebhook({ mode: "polling", api, secret: "secret" }),
    ).resolves.toBe(false);
    expect(api.calls).toHaveLength(0);
  });

  it("registers the public HTTPS URL with the secret", async () => {
    const api = fakeApi();
    const logs: string[] = [];
    const configured = await configureTelegramWebhook({
      mode: "webhook",
      api,
      url: "https://chatlens.example/v1/telegram/webhook/default",
      secret: "hook-secret",
      log: (line) => logs.push(line),
    });
    expect(configured).toBe(true);
    expect(api.calls).toEqual([
      {
        url: "https://chatlens.example/v1/telegram/webhook/default",
        secret: "hook-secret",
      },
    ]);
    expect(logs[0]).toContain("telegram webhook set");
  });

  it("requires a bot token, URL, secret and HTTPS", async () => {
    await expect(
      configureTelegramWebhook({ mode: "webhook", secret: "s" }),
    ).rejects.toThrow("TELEGRAM_BOT_TOKEN");
    await expect(
      configureTelegramWebhook({ mode: "webhook", api: fakeApi(), secret: "s" }),
    ).rejects.toThrow("TELEGRAM_WEBHOOK_URL");
    await expect(
      configureTelegramWebhook({
        mode: "webhook",
        api: fakeApi(),
        url: "http://chatlens.example/hook",
        secret: "s",
      }),
    ).rejects.toThrow("HTTPS");
    await expect(
      configureTelegramWebhook({
        mode: "webhook",
        api: fakeApi(),
        url: "https://chatlens.example/hook",
        secret: " ",
      }),
    ).rejects.toThrow("TELEGRAM_WEBHOOK_SECRET");
  });
});
