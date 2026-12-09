import type { TelegramApi } from "./api.js";

export interface WebhookSetupOptions {
  mode: string;
  api?: Pick<TelegramApi, "setWebhook">;
  url?: string;
  secret: string;
  log?: (line: string) => void;
}

export async function configureTelegramWebhook(
  options: WebhookSetupOptions,
): Promise<boolean> {
  if (options.mode !== "webhook") return false;
  if (!options.api) {
    throw new Error("TELEGRAM_BOT_TOKEN is required when TELEGRAM_MODE=webhook");
  }
  const url = options.url?.trim();
  if (!url) {
    throw new Error("TELEGRAM_WEBHOOK_URL is required when TELEGRAM_MODE=webhook");
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("TELEGRAM_WEBHOOK_URL must be an absolute URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("TELEGRAM_WEBHOOK_URL must use HTTPS");
  }
  if (!options.secret.trim()) {
    throw new Error("TELEGRAM_WEBHOOK_SECRET is required when TELEGRAM_MODE=webhook");
  }
  await options.api.setWebhook(url, options.secret);
  options.log?.(`telegram webhook set: ${url}`);
  return true;
}
