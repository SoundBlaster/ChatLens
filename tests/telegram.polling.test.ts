import { describe, expect, it } from "vitest";
import type { BoardConfig, TelegramUpdate } from "../src/domain/types.js";
import { SqliteRepository } from "../src/storage/sqlite.js";
import { runPolling } from "../src/telegram/polling.js";

const NOW = new Date("2026-06-01T12:00:00Z");

function config(): BoardConfig {
  return {
    schema_version: 1,
    name: "Polling",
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

function messageUpdate(): TelegramUpdate {
  const url = "https://example.com/poll";
  const text = `Role ${url}`;
  return {
    update_id: 100,
    message: {
      message_id: 1,
      date: Math.floor(NOW.getTime() / 1000),
      chat: { id: -1001 },
      from: { id: 42 },
      text,
      entities: [{ type: "url", offset: text.indexOf(url), length: url.length }],
    },
  };
}

describe("runPolling", () => {
  it("feeds getUpdates into the pipeline and advances the offset", async () => {
    const repo = new SqliteRepository();
    const board = await repo.createBoard({
      config: config(),
      secret: "s",
      now: NOW.toISOString(),
    });
    const offsets: number[] = [];
    const controller = new AbortController();
    let calls = 0;
    const api = {
      getUpdates: async (args: { offset?: number; timeout?: number }) => {
        offsets.push(args.offset ?? 0);
        calls += 1;
        if (calls === 1) return [messageUpdate()];
        controller.abort();
        return [];
      },
    };

    await runPolling({ api, repo, instance: "bot", now: () => NOW, signal: controller.signal });

    expect(offsets[1]).toBe(101);
    expect(await repo.listOccurrences(board.id, board.chatId, 1)).toHaveLength(1);
  });

  it("accepts channel_post updates (unknown author -> pending)", async () => {
    const repo = new SqliteRepository();
    const board = await repo.createBoard({
      config: config(),
      secret: "s",
      now: NOW.toISOString(),
    });
    const controller = new AbortController();
    let calls = 0;
    const url = "https://example.com/channel";
    const update: TelegramUpdate = {
      update_id: 200,
      channel_post: {
        message_id: 2,
        date: Math.floor(NOW.getTime() / 1000),
        chat: { id: -1001 },
        text: url,
        entities: [{ type: "url", offset: 0, length: url.length }],
      },
    };
    const api = {
      getUpdates: async () => {
        calls += 1;
        if (calls === 1) return [update];
        controller.abort();
        return [];
      },
    };

    await runPolling({ api, repo, instance: "bot", now: () => NOW, signal: controller.signal });

    const rows = await repo.listOccurrences(board.id, board.chatId, 2);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.visibility).toBe("pending");
  });
});
