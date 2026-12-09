import { describe, expect, it } from "vitest";
import { authorKey } from "../src/domain/author.js";
import { normalizeEntity } from "../src/domain/templates.js";
import type { Board, BoardConfig, TelegramUpdate } from "../src/domain/types.js";
import { processUpdate } from "../src/ingestion/process-update.js";
import { importRecords } from "../src/services/import.js";
import { enqueueNotificationsForPublication } from "../src/services/notify.js";
import type { ChatMemberStatus } from "../src/telegram/api.js";
import { SqliteRepository } from "../src/storage/sqlite.js";
import type { SourceAdapter } from "../src/sources/adapter.js";
import { processNextJob } from "../src/worker/enrichment.js";
import {
  processNextNotification,
  type NotificationDelivery,
} from "../src/worker/notifications.js";

const NOW = new Date("2026-06-01T12:00:00Z");
const DATE_SECONDS = Math.floor(NOW.getTime() / 1000);

function config(moderation: BoardConfig["publication"]["moderation"] = "automatic"): BoardConfig {
  return {
    schema_version: 1,
    name: "Subs",
    source: { chat_id: "-1001", topic_id: null },
    access: "members",
    entity_schema: "vacancy_v1",
    allowed_domains: ["example.com"],
    publication: {
      ttl_seconds: 3600,
      max_active_per_author: 5,
      moderation,
      anonymous: true,
    },
  };
}

function update(updateId: number, messageId: number, url: string): TelegramUpdate {
  const text = `Role ${url}`;
  return {
    update_id: updateId,
    message: {
      message_id: messageId,
      date: DATE_SECONDS,
      chat: { id: -1001 },
      from: { id: 42 },
      text,
      entities: [{ type: "url", offset: text.indexOf(url), length: url.length }],
    },
  };
}

function membership(status: ChatMemberStatus | null) {
  return { getStatusUncached: async () => status };
}

function recorder(): { delivery: NotificationDelivery; sent: { userId: string; text: string }[] } {
  const sent: { userId: string; text: string }[] = [];
  return {
    sent,
    delivery: {
      send: async (userId, text) => {
        sent.push({ userId, text });
      },
    },
  };
}

async function setup(moderation: BoardConfig["publication"]["moderation"] = "automatic") {
  const repo = new SqliteRepository();
  const board = await repo.createBoard({
    config: config(moderation),
    secret: "board-secret",
    now: NOW.toISOString(),
  });
  return { repo, board };
}

async function publication(
  repo: SqliteRepository,
  board: Board,
  messageId: number,
  url: string,
  company = "Acme",
) {
  return repo.upsertOccurrence({
    board,
    chatId: board.chatId,
    messageId,
    canonicalUrl: url,
    sourceDate: NOW.toISOString(),
    authorKey: authorKey(board.secret, 42),
    entity: normalizeEntity("vacancy_v1", { title: "Role", company }),
    now: NOW,
  });
}

describe("notification worker", () => {
  it("sends live ingestions only after explicit opt-in", async () => {
    const { repo, board } = await setup();
    const { delivery, sent } = recorder();

    const saved = await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: {},
      enabled: false,
      now: NOW,
    });
    await processUpdate(repo, update(1, 1, "https://example.com/job-1"), NOW);
    expect(await processNextNotification({ repo, delivery, now: () => NOW })).toBe("idle");
    expect(sent).toHaveLength(0);

    await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: {},
      enabled: true,
      now: NOW,
    });
    await processUpdate(repo, update(2, 2, "https://example.com/job-2"), NOW);
    expect(
      await processNextNotification({ repo, delivery, now: () => NOW, membership: membership("member") }),
    ).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.userId).toBe("42");
    expect(sent[0]?.text).toContain("https://example.com/job-2");
    expect(saved.id).toBeTruthy();
  });

  it("does not notify for history import", async () => {
    const { repo, board } = await setup();
    const { delivery, sent } = recorder();
    await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: {},
      enabled: true,
      now: NOW,
    });

    await importRecords(
      repo,
      board,
      [{ messageId: 10, sourceDate: NOW.toISOString(), urls: ["https://example.com/old"] }],
      NOW,
    );
    expect(await processNextNotification({ repo, delivery, now: () => NOW })).toBe("idle");
    expect(sent).toHaveLength(0);
  });

  it("skips delivery when membership was revoked", async () => {
    const { repo, board } = await setup();
    const { delivery, sent } = recorder();
    await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: {},
      enabled: true,
      now: NOW,
    });
    const outcome = await publication(repo, board, 1, "https://example.com/job-1");
    await enqueueNotificationsForPublication(repo, board.id, outcome.id!, NOW);

    expect(
      await processNextNotification({
        repo,
        delivery,
        now: () => NOW,
        membership: membership("left"),
      }),
    ).toBe("skipped");
    expect(sent).toHaveLength(0);
  });

  it("deduplicates a repeated event by subscription and listing", async () => {
    const { repo, board } = await setup();
    const { delivery, sent } = recorder();
    await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: {},
      enabled: true,
      now: NOW,
    });
    const outcome = await publication(repo, board, 1, "https://example.com/job-1");
    await enqueueNotificationsForPublication(repo, board.id, outcome.id!, NOW);
    await enqueueNotificationsForPublication(repo, board.id, outcome.id!, NOW);

    expect(
      await processNextNotification({ repo, delivery, now: () => NOW, membership: membership("member") }),
    ).toBe("sent");
    expect(await processNextNotification({ repo, delivery, now: () => NOW })).toBe("idle");
    expect(sent).toHaveLength(1);
  });

  it("matches saved typed filters", async () => {
    const { repo, board } = await setup();
    const { delivery, sent } = recorder();
    await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: { company: "Other" },
      enabled: true,
      now: NOW,
    });
    const outcome = await publication(repo, board, 1, "https://example.com/job-1", "Acme");
    expect(await enqueueNotificationsForPublication(repo, board.id, outcome.id!, NOW)).toBe(0);
    expect(await processNextNotification({ repo, delivery, now: () => NOW })).toBe("idle");
    expect(sent).toHaveLength(0);
  });

  it("retries delivery and exposes attempts until success", async () => {
    const { repo, board } = await setup();
    let calls = 0;
    const delivery: NotificationDelivery = {
      send: async () => {
        calls += 1;
        if (calls < 3) throw new Error("telegram unavailable");
      },
    };
    await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: {},
      enabled: true,
      now: NOW,
    });
    const outcome = await publication(repo, board, 1, "https://example.com/job-1");
    await enqueueNotificationsForPublication(repo, board.id, outcome.id!, NOW);

    let clock = NOW.getTime();
    const now = () => new Date(clock);
    expect(
      await processNextNotification({ repo, delivery, now, membership: membership("member") }),
    ).toBe("retried");
    clock += 5000;
    expect(
      await processNextNotification({ repo, delivery, now, membership: membership("member") }),
    ).toBe("retried");
    clock += 10000;
    expect(
      await processNextNotification({ repo, delivery, now, membership: membership("member") }),
    ).toBe("sent");
    expect(calls).toBe(3);
  });

  it("rechecks filters against enriched live metadata", async () => {
    const { repo, board } = await setup();
    const { delivery, sent } = recorder();
    await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: { salaryMin: 90000 },
      enabled: true,
      now: NOW,
    });
    await processUpdate(repo, update(1, 1, "https://example.com/job-1"), NOW);
    expect(await processNextNotification({ repo, delivery, now: () => NOW })).toBe("idle");

    const adapter: SourceAdapter = {
      enrich: async () => ({
        sourceStatus: "available",
        entity: normalizeEntity("vacancy_v1", { salary_min: 120000, currency: "RUB" }),
      }),
    };
    expect(await processNextJob({ repo, adapter, now: () => NOW })).toBe("processed");
    expect(
      await processNextNotification({ repo, delivery, now: () => NOW, membership: membership("member") }),
    ).toBe("sent");
    expect(sent).toHaveLength(1);
  });

  it("does not notify for history import even after enrichment", async () => {
    const { repo, board } = await setup();
    const { delivery, sent } = recorder();
    await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: { salaryMin: 90000 },
      enabled: true,
      now: NOW,
    });
    await importRecords(
      repo,
      board,
      [{ messageId: 10, sourceDate: NOW.toISOString(), urls: ["https://example.com/old"] }],
      NOW,
    );
    const adapter: SourceAdapter = {
      enrich: async () => ({
        sourceStatus: "available",
        entity: normalizeEntity("vacancy_v1", { salary_min: 120000, currency: "RUB" }),
      }),
    };
    expect(await processNextJob({ repo, adapter, now: () => NOW })).toBe("processed");
    expect(await processNextNotification({ repo, delivery, now: () => NOW })).toBe("idle");
    expect(sent).toHaveLength(0);
  });

  it("retries when the membership check is temporarily unavailable", async () => {
    const { repo, board } = await setup();
    const { delivery, sent } = recorder();
    let checks = 0;
    const flakyMembership = {
      getStatusUncached: async (): Promise<ChatMemberStatus | null> => {
        checks += 1;
        return checks === 1 ? null : "member";
      },
    };
    await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: {},
      enabled: true,
      now: NOW,
    });
    const outcome = await publication(repo, board, 1, "https://example.com/job-1");
    await enqueueNotificationsForPublication(repo, board.id, outcome.id!, NOW);

    let clock = NOW.getTime();
    const now = () => new Date(clock);
    expect(
      await processNextNotification({ repo, delivery, now, membership: flakyMembership }),
    ).toBe("retried");
    clock += 5000;
    expect(
      await processNextNotification({ repo, delivery, now, membership: flakyMembership }),
    ).toBe("sent");
    expect(sent).toHaveLength(1);
  });

  it("waits for the first active visibility under manual moderation", async () => {
    const { repo, board } = await setup("manual");
    const { delivery, sent } = recorder();
    await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: {},
      enabled: true,
      now: NOW,
    });
    await processUpdate(repo, update(1, 1, "https://example.com/job-1"), NOW);
    expect(await processNextNotification({ repo, delivery, now: () => NOW })).toBe("idle");

    const occurrences = await repo.listOccurrences(board.id, board.chatId, 1);
    const pending = occurrences[0]!;
    await repo.setVisibility(board.id, pending.id, "active");
    await enqueueNotificationsForPublication(repo, board.id, pending.id, NOW);

    expect(
      await processNextNotification({ repo, delivery, now: () => NOW, membership: membership("member") }),
    ).toBe("sent");
    expect(sent).toHaveLength(1);
  });
});
