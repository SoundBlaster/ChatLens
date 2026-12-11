import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { buildApp } from "./api/app.js";
import { createRepository } from "./storage/factory.js";
import { createSourceAdapter } from "./sources/domain.js";
import { TelegramApi } from "./telegram/api.js";
import { TelegramMembershipGateway } from "./telegram/membership.js";
import { runPolling } from "./telegram/polling.js";
import { configureTelegramWebhook } from "./telegram/webhook-setup.js";
import { runWorker } from "./worker/enrichment.js";
import { runNotificationWorker } from "./worker/notifications.js";
import { createBillingService, loadBillingSettings } from "./services/billing.js";
import { FixedWindowRateLimiter } from "./rate-limit.js";

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
const databaseUrl = process.env.DATABASE_URL;
const rawDatabasePath = process.env.DATABASE_PATH ?? ".data/chatlens.db";
const databasePath = rawDatabasePath === ":memory:" ? ":memory:" : resolve(rawDatabasePath);

if (!databaseUrl && databasePath !== ":memory:") {
  mkdirSync(dirname(databasePath), { recursive: true });
}

const repo = await createRepository({ databaseUrl, sqlitePath: databasePath });
const botToken = process.env.TELEGRAM_BOT_TOKEN;
const sessionSecret = process.env.SESSION_SECRET ?? "local-dev-session-secret";
const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET ?? "local-dev-secret";
const fakeAuth = (process.env.TELEGRAM_FAKE_AUTH ?? "1") !== "0";
const botApi = botToken ? new TelegramApi({ token: botToken }) : undefined;
const membership = botApi ? new TelegramMembershipGateway(botApi) : undefined;
const billingSettings = loadBillingSettings(process.env);
if (billingSettings && !botApi) {
  console.error("BILLING_ENABLED=1 requires TELEGRAM_BOT_TOKEN");
  process.exit(1);
}
const billing =
  billingSettings && botApi
    ? createBillingService({
        repo,
        api: botApi,
        settings: billingSettings,
        log: (line) => console.log(line),
      })
    : undefined;
const rateLimiter = new FixedWindowRateLimiter();
const rateLimit = {
  auth: {
    limit: positiveInt(process.env.AUTH_RATE_LIMIT, 20),
    windowMs: positiveInt(process.env.AUTH_RATE_WINDOW_SECONDS, 60) * 1000,
  },
  import: {
    limit: positiveInt(process.env.IMPORT_RATE_LIMIT, 5),
    windowMs: positiveInt(process.env.IMPORT_RATE_WINDOW_SECONDS, 60) * 1000,
  },
};
const fetchRateLimit = {
  limit: positiveInt(process.env.SOURCE_FETCH_RATE_LIMIT, 60),
  windowMs: positiveInt(process.env.SOURCE_FETCH_RATE_WINDOW_SECONDS, 60) * 1000,
};
const app = buildApp({
  repo,
  webhookSecret,
  rateLimiter,
  rateLimit,
  ...(botToken ? { botToken } : {}),
  sessionSecret,
  fakeAuth,
  ...(membership ? { membership } : {}),
  ...(billing ? { billing } : {}),
  logger: true,
});

const pollingController = new AbortController();
let pollingStarted = false;
let webhookConfigured = false;
const telegramMode = process.env.TELEGRAM_MODE ?? "off";

const workerController = new AbortController();
let workerStarted = false;
let notificationWorkerStarted = false;
if (process.env.ENRICHMENT_WORKER === "1") {
  void runWorker({
    repo,
    adapter: createSourceAdapter({ fetchRateLimit }),
    signal: workerController.signal,
    log: (line) => app.log.info(line),
  });
  workerStarted = true;
  if (botApi) {
    void runNotificationWorker({
      repo,
      delivery: {
        send: async (telegramUserId, text) => {
          await botApi.sendMessage(telegramUserId, text);
        },
      },
      ...(membership ? { membership } : {}),
      signal: workerController.signal,
      log: (line) => app.log.info(line),
    });
    notificationWorkerStarted = true;
  }
}

if (telegramMode === "webhook") {
  try {
    webhookConfigured = await configureTelegramWebhook({
      mode: telegramMode,
      ...(botApi ? { api: botApi } : {}),
      ...(process.env.TELEGRAM_WEBHOOK_URL ? { url: process.env.TELEGRAM_WEBHOOK_URL } : {}),
      secret: process.env.TELEGRAM_WEBHOOK_SECRET ?? "",
      log: (line) => app.log.info(line),
    });
  } catch (error) {
    app.log.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
} else if (telegramMode === "polling" && botApi) {
  try {
    await botApi.deleteWebhook();
  } catch (error) {
    app.log.warn(`deleteWebhook failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  void runPolling({
    api: botApi,
    repo,
    instance: process.env.TELEGRAM_INSTANCE ?? "default",
    ...(billing ? { billing } : {}),
    signal: pollingController.signal,
    log: (line) => app.log.info(line),
  });
  pollingStarted = true;
} else if (telegramMode !== "off") {
  app.log.error(`unsupported TELEGRAM_MODE: ${telegramMode}`);
  process.exit(1);
}

const shutdown = async (): Promise<void> => {
  pollingController.abort();
  workerController.abort();
  await app.close();
  await repo.close();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

try {
  const address = await app.listen({ port, host });
  app.log.info(
    `ChatLens listening on ${address} (${repo.kind}${
      pollingStarted ? ", telegram polling" : ""
    }${webhookConfigured ? ", telegram webhook" : ""}${workerStarted ? ", enrichment worker" : ""}${
      notificationWorkerStarted ? ", notification worker" : ""
    })`,
  );
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
