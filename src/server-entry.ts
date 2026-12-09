import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { buildApp } from "./api/app.js";
import { createRepository } from "./storage/factory.js";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
const databaseUrl = process.env.DATABASE_URL;
const rawDatabasePath = process.env.DATABASE_PATH ?? ".data/chatlens.db";
const databasePath = rawDatabasePath === ":memory:" ? ":memory:" : resolve(rawDatabasePath);

if (!databaseUrl && databasePath !== ":memory:") {
  mkdirSync(dirname(databasePath), { recursive: true });
}

const repo = await createRepository({ databaseUrl, sqlitePath: databasePath });
const app = buildApp({
  repo,
  webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET ?? "local-dev-secret",
  ...(process.env.TELEGRAM_BOT_TOKEN ? { botToken: process.env.TELEGRAM_BOT_TOKEN } : {}),
  logger: true,
});

const shutdown = async (): Promise<void> => {
  await app.close();
  await repo.close();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

try {
  const address = await app.listen({ port, host });
  app.log.info(`ChatLens listening on ${address} (${repo.kind})`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
