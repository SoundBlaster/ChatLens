import { describe, expect, it } from "vitest";
import { processUpdate } from "../src/ingestion/process-update.js";
import { handleWebhook } from "../src/ingestion/webhook.js";
import type { BoardConfig, TelegramUpdate } from "../src/domain/types.js";
import { SqliteRepository } from "../src/storage/sqlite.js";

const NOW = new Date("2026-06-01T12:00:00Z");
const DATE_SECONDS = Math.floor(NOW.getTime() / 1000);

function config(): BoardConfig {
  return {
    schema_version: 1,
    name: "Jobs",
    source: { chat_id: "-1001", topic_id: null },
    access: "members",
    entity_schema: "vacancy_v1",
    allowed_domains: ["example.com"],
    publication: {
      ttl_seconds: 3600,
      max_active_per_author: 5,
      moderation: "automatic",
      anonymous: true,
    },
  };
}

async function setup() {
  const repo = new SqliteRepository();
  const board = await repo.createBoard({
    config: config(),
    secret: "secret",
    now: NOW.toISOString(),
  });
  return { repo, board };
}

function withUrl(
  url = "https://example.com/item",
  override: Record<string, unknown> = {},
): TelegramUpdate {
  const text = `Role ${url}`;
  const offset = text.indexOf(url);
  return {
    update_id: 1,
    message: {
      message_id: 1,
      date: DATE_SECONDS,
      chat: { id: -1001 },
      from: { id: 42 },
      text,
      entities: [{ type: "url", offset, length: url.length }],
      ...override,
    },
  };
}

function withUrls(urls: string[], override: Record<string, unknown> = {}): TelegramUpdate {
  const text = urls.map((url, index) => `Item ${index + 1} ${url}`).join(" ");
  return {
    update_id: 1,
    message: {
      message_id: 1,
      date: DATE_SECONDS,
      chat: { id: -1001 },
      from: { id: 42 },
      text,
      entities: urls.map((url) => ({
        type: "url",
        offset: text.indexOf(url),
        length: url.length,
      })),
      ...override,
    },
  };
}

async function setupSharedSource() {
  const repo = new SqliteRepository();
  const vacancy = config();
  vacancy.source = { chat_id: "-1001", topic_id: null };
  vacancy.allowed_domains = ["jobs.example.com"];
  const product = config();
  product.name = "Products";
  product.source = { chat_id: "-1001", topic_id: null };
  product.entity_schema = "product_v1";
  product.allowed_domains = ["shop.example.com"];
  const vacancyBoard = await repo.createBoard({
    config: vacancy,
    secret: "vacancy-secret",
    now: NOW.toISOString(),
  });
  const productBoard = await repo.createBoard({
    config: product,
    secret: "product-secret",
    now: NOW.toISOString(),
  });
  return { repo, vacancyBoard, productBoard };
}

describe("processUpdate", () => {
  it("inserts a valid link into the catalog", async () => {
    const { repo, board } = await setup();
    const result = await processUpdate(repo, withUrl(), NOW);
    expect(result).toMatchObject({ matched: true, inserted: 1 });
    expect((await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 })).items).toHaveLength(
      1,
    );
  });

  it("is idempotent for a repeated update", async () => {
    const { repo } = await setup();
    await processUpdate(repo, withUrl(), NOW);
    const second = await processUpdate(repo, withUrl(), NOW);
    expect(second.inserted).toBe(0);
    expect(second.duplicates).toBe(1);
  });

  it("reconciles an edit that removes the URL", async () => {
    const { repo } = await setup();
    await processUpdate(repo, withUrl(), NOW);
    const edited: TelegramUpdate = {
      update_id: 2,
      edited_message: {
        message_id: 1,
        date: DATE_SECONDS,
        chat: { id: -1001 },
        from: { id: 42 },
        text: "no link now",
        entities: [],
      },
    };
    const result = await processUpdate(repo, edited, NOW);
    expect(result.hidden).toBe(1);
  });

  it("evicts the oldest live listing when the author quota is full", async () => {
    const repo = new SqliteRepository();
    const cfg = config();
    cfg.publication.max_active_per_author = 1;
    const board = await repo.createBoard({ config: cfg, secret: "secret", now: NOW.toISOString() });
    await processUpdate(repo, withUrl("https://example.com/item/1"), NOW);
    const second = withUrl("https://example.com/item/2");
    second.message!.message_id = 2;
    const result = await processUpdate(repo, second, NOW);
    expect(result.inserted).toBe(1);
    const catalog = await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 });
    expect(catalog.items).toHaveLength(1);
    expect(catalog.items[0]?.canonicalUrl).toBe("https://example.com/item/2");
    expect((await repo.listOccurrences(board.id, board.chatId, 1))[0]?.visibility).toBe("evicted");
  });

  it("quarantines unknown authors as pending", async () => {
    const { repo, board } = await setup();
    const update = withUrl();
    delete update.message?.from;
    await processUpdate(repo, update, NOW);
    expect((await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 })).items).toHaveLength(
      0,
    );
    expect((await repo.listOccurrences(board.id, board.chatId, 1))[0]?.visibility).toBe("pending");
  });

  it("routes only messages from the configured topic", async () => {
    const repo = new SqliteRepository();
    const cfg = config();
    cfg.source = { chat_id: "-1001", topic_id: "77" };
    const board = await repo.createBoard({ config: cfg, secret: "secret", now: NOW.toISOString() });
    const wrong = withUrl();
    wrong.message!.message_thread_id = 88;
    expect(await processUpdate(repo, wrong, NOW)).toMatchObject({ matched: false, inserted: 0 });
    const right = withUrl();
    right.message!.message_thread_id = 77;
    expect((await processUpdate(repo, right, NOW)).inserted).toBe(1);
    expect((await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 })).items).toHaveLength(1);
  });

  it("drops disallowed domains", async () => {
    const { repo, board } = await setup();
    const result = await processUpdate(repo, withUrl("https://evil.example.org/x"), NOW);
    expect(result.inserted).toBe(0);
    expect((await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 })).items).toHaveLength(
      0,
    );
  });

  it("routes one shared-source message to each matching board", async () => {
    const { repo, vacancyBoard, productBoard } = await setupSharedSource();
    const result = await processUpdate(
      repo,
      withUrls(["https://jobs.example.com/v/1", "https://shop.example.com/p/1"]),
      NOW,
    );
    expect(result).toMatchObject({ matched: true, inserted: 2 });
    const vacancy = await repo.listCatalog({ boardId: vacancyBoard.id, now: NOW, limit: 10 });
    const product = await repo.listCatalog({ boardId: productBoard.id, now: NOW, limit: 10 });
    expect(vacancy.items.map((item) => item.canonicalUrl)).toEqual([
      "https://jobs.example.com/v/1",
    ]);
    expect(product.items.map((item) => item.canonicalUrl)).toEqual([
      "https://shop.example.com/p/1",
    ]);
  });

  it("is idempotent across every routed board", async () => {
    const { repo, vacancyBoard, productBoard } = await setupSharedSource();
    const update = withUrls(["https://jobs.example.com/v/1", "https://shop.example.com/p/1"]);
    expect((await processUpdate(repo, update, NOW)).inserted).toBe(2);
    const second = await processUpdate(repo, update, NOW);
    expect(second).toMatchObject({ inserted: 0, duplicates: 2 });
    expect(
      (await repo.listCatalog({ boardId: vacancyBoard.id, now: NOW, limit: 10 })).items,
    ).toHaveLength(1);
    expect(
      (await repo.listCatalog({ boardId: productBoard.id, now: NOW, limit: 10 })).items,
    ).toHaveLength(1);
  });

  it("reconciles an edit only in boards that accepted the URL", async () => {
    const { repo, vacancyBoard, productBoard } = await setupSharedSource();
    const update = withUrls(["https://jobs.example.com/v/1", "https://shop.example.com/p/1"]);
    await processUpdate(repo, update, NOW);
    const edited = withUrls(["https://jobs.example.com/v/1"]);
    edited.update_id = 2;
    edited.edited_message = edited.message;
    delete edited.message;
    const result = await processUpdate(repo, edited, NOW);
    expect(result.hidden).toBe(1);
    expect(
      (await repo.listCatalog({ boardId: vacancyBoard.id, now: NOW, limit: 10 })).items,
    ).toHaveLength(1);
    expect(
      (await repo.listCatalog({ boardId: productBoard.id, now: NOW, limit: 10 })).items,
    ).toHaveLength(0);
  });

  it("does not create a publication when no board accepts the URL", async () => {
    const { repo, vacancyBoard, productBoard } = await setupSharedSource();
    const result = await processUpdate(repo, withUrls(["https://other.example.com/x"]), NOW);
    expect(result).toMatchObject({ matched: true, inserted: 0 });
    expect(
      (await repo.listCatalog({ boardId: vacancyBoard.id, now: NOW, limit: 10 })).items,
    ).toHaveLength(0);
    expect(
      (await repo.listCatalog({ boardId: productBoard.id, now: NOW, limit: 10 })).items,
    ).toHaveLength(0);
  });

  it("keeps an unmatched shared-source update durable", async () => {
    const { repo } = await setupSharedSource();
    const update = withUrls(["https://other.example.com/x"]);
    const first = await handleWebhook(repo, "bot", update, NOW);
    expect(first.result).toMatchObject({ matched: true, inserted: 0 });
    const second = await handleWebhook(repo, "bot", update, NOW);
    expect(second.duplicate).toBe(true);
  });

  it("fans one URL out to every board that allows it", async () => {
    const repo = new SqliteRepository();
    const vacancy = config();
    vacancy.allowed_domains = ["shared.example.com"];
    const product = config();
    product.name = "Products";
    product.entity_schema = "product_v1";
    product.allowed_domains = ["shared.example.com"];
    const vacancyBoard = await repo.createBoard({
      config: vacancy,
      secret: "v",
      now: NOW.toISOString(),
    });
    const productBoard = await repo.createBoard({
      config: product,
      secret: "p",
      now: NOW.toISOString(),
    });
    const result = await processUpdate(repo, withUrls(["https://shared.example.com/x"]), NOW);
    expect(result.inserted).toBe(2);
    expect(
      (await repo.listCatalog({ boardId: vacancyBoard.id, now: NOW, limit: 10 })).items,
    ).toHaveLength(1);
    expect(
      (await repo.listCatalog({ boardId: productBoard.id, now: NOW, limit: 10 })).items,
    ).toHaveLength(1);
  });
});

describe("handleWebhook", () => {
  it("ignores a duplicate update_id", async () => {
    const { repo } = await setup();
    const first = await handleWebhook(repo, "bot", withUrl(), NOW);
    const second = await handleWebhook(repo, "bot", withUrl(), NOW);
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.result).toBeNull();
  });
});
