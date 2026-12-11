import { describe, expect, it } from "vitest";
import { authorKey } from "../src/domain/author.js";
import type { Board, BoardConfig } from "../src/domain/types.js";
import { normalizeEntity } from "../src/domain/templates.js";
import { SqliteRepository } from "../src/storage/sqlite.js";
import type { OccurrenceInput } from "../src/storage/repository.js";

const NOW = new Date("2026-06-01T12:00:00Z");

function config(overrides: Partial<BoardConfig["publication"]> = {}): BoardConfig {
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
      ...overrides,
    },
  };
}

async function setup(publicationOverrides: Partial<BoardConfig["publication"]> = {}) {
  const repo = new SqliteRepository();
  const board = await repo.createBoard({
    config: config(publicationOverrides),
    secret: "board-secret",
    now: NOW.toISOString(),
  });
  return { repo, board };
}

function occurrence(
  board: Board,
  overrides: Partial<OccurrenceInput> = {},
): OccurrenceInput {
  return {
    board,
    chatId: board.chatId,
    messageId: 1,
    canonicalUrl: "https://example.com/item/1",
    sourceDate: NOW.toISOString(),
    authorKey: authorKey(board.secret, 42),
    entity: normalizeEntity("vacancy_v1", { title: "Role" }),
    now: NOW,
    ...overrides,
  };
}

describe("SqliteRepository", () => {
  it("deduplicates source events by (instance, update_id)", async () => {
    const { repo } = await setup();
    expect((await repo.recordEvent("bot", 10, { a: 1 })).duplicate).toBe(false);
    expect((await repo.recordEvent("bot", 10, { a: 1 })).duplicate).toBe(true);
    expect((await repo.recordEvent("bot", 11, { a: 1 })).duplicate).toBe(false);
  });

  it("deduplicates the same occurrence", async () => {
    const { repo, board } = await setup();
    const first = await repo.upsertOccurrence(occurrence(board));
    const second = await repo.upsertOccurrence(occurrence(board));
    expect(first.status).toBe("inserted");
    expect(second.status).toBe("duplicate");
    expect(await repo.listOccurrences(board.id, board.chatId, 1)).toHaveLength(1);
  });

  it("evicts the oldest active occurrence when live ingestion exceeds quota", async () => {
    const { repo, board } = await setup({ max_active_per_author: 1 });
    const first = await repo.upsertOccurrence(
      occurrence(board, { messageId: 1, evictOverQuota: true }),
    );
    expect(first.status).toBe("inserted");
    const second = await repo.upsertOccurrence(
      occurrence(board, {
        messageId: 2,
        canonicalUrl: "https://example.com/item/2",
        evictOverQuota: true,
      }),
    );
    expect(second.status).toBe("inserted");
    expect((await repo.getPublication(board.id, first.id!))?.visibility).toBe("evicted");
    const { items } = await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 });
    expect(items).toHaveLength(1);
    expect(items[0]?.messageId).toBe(2);
  });

  it("still skips over-quota inserts when eviction is not requested", async () => {
    const { repo, board } = await setup({ max_active_per_author: 1 });
    await repo.upsertOccurrence(occurrence(board, { messageId: 1 }));
    expect(
      (
        await repo.upsertOccurrence(
          occurrence(board, { messageId: 2, canonicalUrl: "https://example.com/item/2" }),
        )
      ).status,
    ).toBe("quota");
  });

  it("evicts oldest records down to a reduced quota for live ingestion", async () => {
    const { repo, board } = await setup({ max_active_per_author: 3 });
    for (let i = 1; i <= 3; i += 1) {
      await repo.upsertOccurrence(
        occurrence(board, {
          messageId: i,
          canonicalUrl: `https://example.com/item/${i}`,
          sourceDate: new Date(Date.UTC(2026, 5, 1, 11, i)).toISOString(),
          evictOverQuota: true,
        }),
      );
    }
    const cfg = { ...board.config, publication: { ...board.config.publication, max_active_per_author: 1 } };
    await repo.updateBoardConfig(board.id, board.configVersion, cfg, NOW.toISOString());
    const reduced = (await repo.getBoard(board.id))!;
    const outcome = await repo.upsertOccurrence(
      occurrence(reduced, {
        messageId: 4,
        canonicalUrl: "https://example.com/item/4",
        sourceDate: new Date("2026-06-01T11:59:00Z").toISOString(),
        evictOverQuota: true,
      }),
    );
    expect(outcome.status).toBe("inserted");
    const { items } = await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 });
    expect(items).toHaveLength(1);
    expect(items[0]?.messageId).toBe(4);
  });

  it("does not charge quota for an already-expired record", async () => {
    const { repo, board } = await setup({ max_active_per_author: 1 });
    const old = new Date("2020-01-01T00:00:00Z").toISOString();
    expect((await repo.upsertOccurrence(occurrence(board, { sourceDate: old }))).status).toBe(
      "expired",
    );
    expect(
      (
        await repo.upsertOccurrence(
          occurrence(board, { messageId: 2, canonicalUrl: "https://example.com/item/2" }),
        )
      ).status,
    ).toBe("inserted");
  });

  it("keeps tenant data isolated", async () => {
    const repo = new SqliteRepository();
    const a = await repo.createBoard({ config: config(), secret: "a", now: NOW.toISOString() });
    const bConfig = config();
    bConfig.source = { chat_id: "-1002", topic_id: null };
    const b = await repo.createBoard({ config: bConfig, secret: "b", now: NOW.toISOString() });
    await repo.upsertOccurrence(occurrence(a));
    expect((await repo.listCatalog({ boardId: a.id, now: NOW, limit: 10 })).items).toHaveLength(1);
    expect((await repo.listCatalog({ boardId: b.id, now: NOW, limit: 10 })).items).toHaveLength(0);
  });

  it("collapses duplicate URLs into one catalog listing", async () => {
    const { repo, board } = await setup();
    const older = new Date("2026-06-01T11:30:00Z").toISOString();
    const newer = new Date("2026-06-01T11:45:00Z").toISOString();
    await repo.upsertOccurrence(occurrence(board, { messageId: 1, sourceDate: older }));
    await repo.upsertOccurrence(occurrence(board, { messageId: 2, sourceDate: newer }));
    const { items } = await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 });
    expect(items).toHaveLength(1);
    expect(items[0]?.messageId).toBe(2);
  });

  it("reconciles edits by hiding removed URLs and preserving manual hides", async () => {
    const { repo, board } = await setup();
    await repo.upsertOccurrence(occurrence(board));
    const keep = await repo.upsertOccurrence(
      occurrence(board, { canonicalUrl: "https://example.com/item/keep" }),
    );
    await repo.reconcileEdit(board.id, board.chatId, 1, ["https://example.com/item/keep"], NOW);
    const rows = await repo.listOccurrences(board.id, board.chatId, 1);
    const removed = rows.find((row) => row.canonicalUrl.endsWith("/1"));
    const kept = rows.find((row) => row.canonicalUrl.endsWith("/keep"));
    expect(removed?.visibility).toBe("hidden");
    expect(kept?.visibility).toBe("active");
    expect(keep.status).toBe("inserted");
  });

  it("preserves a manual hide across edit reconciliation and duplicate ingestion", async () => {
    const { repo, board } = await setup();
    const url = "https://example.com/item/manual";
    const hidden = await repo.upsertOccurrence(occurrence(board, { canonicalUrl: url }));
    await repo.setVisibility(board.id, hidden.id!, "hidden");
    await repo.reconcileEdit(board.id, board.chatId, 1, [url], NOW);
    const duplicate = await repo.upsertOccurrence(occurrence(board, { canonicalUrl: url }));
    expect(duplicate.status).toBe("duplicate");
    const rows = await repo.listOccurrences(board.id, board.chatId, 1);
    expect(rows.find((row) => row.canonicalUrl === url)?.visibility).toBe("hidden");
    expect((await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 })).items).toHaveLength(
      0,
    );
  });

  it("keeps favorites within one board", async () => {
    const repo = new SqliteRepository();
    const a = await repo.createBoard({ config: config(), secret: "a", now: NOW.toISOString() });
    const bConfig = config();
    bConfig.source = { chat_id: "-1002", topic_id: null };
    const b = await repo.createBoard({ config: bConfig, secret: "b", now: NOW.toISOString() });
    const pub = await repo.upsertOccurrence(occurrence(a));
    await repo.addFavorite(a.id, "777", pub.id!);
    expect(await repo.listFavorites(a.id, "777", NOW)).toHaveLength(1);
    expect(await repo.listFavorites(b.id, "777", NOW)).toHaveLength(0);
  });

  it("paginates the catalog with a stable keyset cursor", async () => {
    const { repo, board } = await setup();
    for (let i = 1; i <= 3; i += 1) {
      await repo.upsertOccurrence(
        occurrence(board, {
          messageId: i,
          canonicalUrl: `https://example.com/item/${i}`,
          sourceDate: new Date(Date.UTC(2026, 5, 1, 11, i)).toISOString(),
        }),
      );
    }
    const first = await repo.listCatalog({ boardId: board.id, now: NOW, limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await repo.listCatalog({
      boardId: board.id,
      now: NOW,
      limit: 2,
      cursor: first.nextCursor,
    });
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });

  it("keeps manually moderated records pending and out of the catalog", async () => {
    const { repo, board } = await setup({ moderation: "manual" });
    await repo.upsertOccurrence(occurrence(board));
    expect((await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 })).items).toHaveLength(
      0,
    );
    expect((await repo.listOccurrences(board.id, board.chatId, 1))[0]?.visibility).toBe("pending");
    expect(await repo.listModerationQueue(board.id, NOW)).toHaveLength(1);
  });

  it("applies typed product filters", async () => {
    const repo = new SqliteRepository();
    const cfg = config();
    cfg.entity_schema = "product_v1";
    cfg.source = { chat_id: "-2001", topic_id: null };
    const board = await repo.createBoard({ config: cfg, secret: "p", now: NOW.toISOString() });
    const add = (messageId: number, url: string, entity: ReturnType<typeof normalizeEntity>) =>
      repo.upsertOccurrence({
        board,
        chatId: board.chatId,
        messageId,
        canonicalUrl: url,
        sourceDate: NOW.toISOString(),
        authorKey: authorKey(board.secret, 1),
        entity,
        now: NOW,
      });
    await add(
      1,
      "https://example.com/a",
      normalizeEntity("product_v1", { title: "A", category: "bikes", currency: "EUR", price_amount: 100, condition: "used" }),
    );
    await add(
      2,
      "https://example.com/b",
      normalizeEntity("product_v1", { title: "B", category: "bikes", currency: "EUR", price_amount: 500, condition: "new" }),
    );
    await add(
      3,
      "https://example.com/c",
      normalizeEntity("product_v1", { title: "C", category: "cars", currency: "USD", price_amount: 100 }),
    );

    const result = await repo.listCatalog({
      boardId: board.id,
      now: NOW,
      limit: 10,
      filters: { category: "bikes", currency: "EUR", priceMin: 200, priceMax: 600 },
    });
    expect(result.items.map((item) => item.canonicalUrl)).toEqual(["https://example.com/b"]);
  });

  it("upserts one subscription per member and board", async () => {
    const { repo, board } = await setup();
    const saved = await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: { company: "Acme" },
      enabled: false,
      now: NOW,
    });
    const optedIn = await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: { company: "Acme" },
      enabled: true,
      now: NOW,
    });
    expect(optedIn.id).toBe(saved.id);
    const listed = await repo.listSubscriptions(board.id, "42");
    expect(listed).toHaveLength(1);
    expect(listed[0]?.enabled).toBe(true);
    expect(await repo.listEnabledSubscriptions(board.id)).toHaveLength(1);
    expect(await repo.deleteSubscription(board.id, "42", saved.id)).toBe(true);
    expect(await repo.listSubscriptions(board.id, "42")).toHaveLength(0);
  });

  it("extends an active billing entitlement from its current expiry", async () => {
    const { repo, board } = await setup();
    const first = await repo.recordPayment({
      boardId: board.id,
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: "charge-1",
      providerPaymentChargeId: "provider-1",
      now: NOW,
    });
    expect(first.status).toBe("recorded");
    const second = await repo.recordPayment({
      boardId: board.id,
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: "charge-2",
      providerPaymentChargeId: "provider-2",
      now: new Date("2026-06-10T12:00:00Z"),
    });
    expect(second.status).toBe("recorded");
    const paid = await repo.getBoard(board.id);
    expect(paid?.billingState).toBe("active");
    expect(paid?.billingExpiresAt).toBe("2026-07-31T12:00:00.000Z");
    const duplicate = await repo.recordPayment({
      boardId: board.id,
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: "charge-1",
      providerPaymentChargeId: "provider-1",
      now: new Date("2026-06-20T12:00:00Z"),
    });
    expect(duplicate.status).toBe("duplicate");
    expect((await repo.getBoard(board.id))?.billingExpiresAt).toBe("2026-07-31T12:00:00.000Z");
  });

  it("recomputes entitlement after a refund", async () => {
    const { repo, board } = await setup();
    await repo.recordPayment({
      boardId: board.id,
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: "charge-1",
      providerPaymentChargeId: null,
      now: NOW,
    });
    await repo.recordPayment({
      boardId: board.id,
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: "charge-2",
      providerPaymentChargeId: null,
      now: new Date("2026-06-11T12:00:00Z"),
    });
    expect((await repo.getBoard(board.id))?.billingExpiresAt).toBe("2026-07-31T12:00:00.000Z");
    expect(await repo.getPayment("charge-1")).toMatchObject({
      boardId: board.id,
      telegramUserId: "42",
      refundedAt: null,
    });
    const refunded = await repo.refundPayment("charge-1", new Date("2026-06-12T00:00:00Z"));
    expect(refunded?.refundedAt).toBe("2026-06-12T00:00:00.000Z");
    const remaining = await repo.getBoard(board.id);
    expect(remaining?.billingState).toBe("active");
    expect(remaining?.billingExpiresAt).toBe("2026-07-11T12:00:00.000Z");
    await repo.refundPayment("charge-2", new Date("2026-06-13T00:00:00Z"));
    const closed = await repo.getBoard(board.id);
    expect(closed?.billingState).toBe("inactive");
    expect(closed?.billingExpiresAt).toBeNull();
    expect(await repo.listPayments(board.id)).toHaveLength(2);
  });

  it("reports a missing board when recording a payment", async () => {
    const { repo } = await setup();
    const result = await repo.recordPayment({
      boardId: "00000000-0000-0000-0000-000000000000",
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: "charge-1",
      providerPaymentChargeId: null,
      now: NOW,
    });
    expect(result.status).toBe("board_missing");
  });

  it("deduplicates notification jobs and leases them once", async () => {
    const { repo, board } = await setup();
    const subscription = await repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: "42",
      filter: {},
      enabled: true,
      now: NOW,
    });
    const outcome = await repo.upsertOccurrence(occurrence(board));
    const input = {
      boardId: board.id,
      subscriptionId: subscription.id,
      publicationId: outcome.id!,
      telegramUserId: "42",
      now: NOW,
    };
    await repo.enqueueNotification(input);
    await repo.enqueueNotification(input);
    const job = await repo.leaseNotification(NOW, 60_000);
    expect(job?.attempts).toBe(1);
    expect(await repo.leaseNotification(NOW, 60_000)).toBeNull();
    await repo.skipJob(job!.id, NOW);
    expect(await repo.leaseNotification(NOW, 60_000)).toBeNull();
  });
});
