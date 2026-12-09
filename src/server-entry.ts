import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { buildApp } from "./api/app.js";
import { createRepository } from "./storage/factory.js";
import { createGenericSourceAdapter } from "./sources/adapter.js";
import { TelegramApi } from "./telegram/api.js";
import { TelegramMembershipGateway } from "./telegram/membership.js";
import { runPolling } from "./telegram/polling.js";
import { runWorker } from "./worker/enrichment.js";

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
const fakeAuth = (process.env.TELEGRAM_FAKE_AUTH ?? "1") !== "0";
const membership = botToken
  ? new TelegramMembershipGateway(new TelegramApi({ token: botToken }))
  : undefined;
const app = buildApp({
  repo,
  webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET ?? "local-dev-secret",
  ...(botToken ? { botToken } : {}),
  sessionSecret,
  fakeAuth,
  ...(membership ? { membership } : {}),
  logger: true,
});

const pollingController = new AbortController();
let pollingStarted = false;
const telegramMode = process.env.TELEGRAM_MODE ?? "off";

const workerController = new AbortController();
let workerStarted = false;
if (process.env.ENRICHMENT_WORKER === "1") {
  void runWorker({
    repo,
    adapter: createGenericSourceAdapter(),
    signal: workerController.signal,
    log: (line) => app.log.info(line),
  });
  workerStarted = true;
}

if (telegramMode === "polling" && botToken) {
  const api = new TelegramApi({ token: botToken });
  try {
    await api.deleteWebhook();
  } catch (error) {
    app.log.warn(`deleteWebhook failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  void runPolling({
    api,
    repo,
    instance: process.env.TELEGRAM_INSTANCE ?? "default",
    signal: pollingController.signal,
    log: (line) => app.log.info(line),
  });
  pollingStarted = true;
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
    }${workerStarted ? ", enrichment worker" : ""})`,
  );
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
