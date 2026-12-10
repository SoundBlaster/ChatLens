import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authorKey } from "../src/domain/author.js";
import type { Board, BoardConfig } from "../src/domain/types.js";
import { normalizeEntity } from "../src/domain/templates.js";
import { PgRepository } from "../src/storage/pg.js";
import type { ImportedPublication, OccurrenceInput } from "../src/storage/repository.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describePg = DATABASE_URL ? describe : describe.skip;
const NOW = new Date("2026-06-01T12:00:00Z");

let seq = 0;
function nextId(): string {
  seq += 1;
  return `${process.pid}-${Date.now()}-${seq}`;
}

function config(): BoardConfig {
  return {
    schema_version: 1,
    name: "PG Jobs",
    source: { chat_id: `-9${nextId()}`, topic_id: null },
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

function occurrence(board: Board, overrides: Partial<OccurrenceInput> = {}): OccurrenceInput {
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

describePg("PgRepository", () => {
  let repo: PgRepository;

  beforeAll(async () => {
    repo = await PgRepository.create(DATABASE_URL as string);
  });

  afterAll(async () => {
    await repo.close();
  });

  async function boardWith(overrides: Partial<BoardConfig["publication"]> = {}): Promise<Board> {
    const cfg = config();
    cfg.publication = { ...cfg.publication, ...overrides };
    return repo.createBoard({ config: cfg, secret: `secret-${nextId()}`, now: NOW.toISOString() });
  }

  it("deduplicates source events and occurrences", async () => {
    const board = await boardWith();
    const instance = nextId();
    const updateId = Math.floor(Math.random() * 1e9);
    expect((await repo.recordEvent(instance, updateId, { a: 1 })).duplicate).toBe(false);
    expect((await repo.recordEvent(instance, updateId, { a: 1 })).duplicate).toBe(true);

    await repo.upsertOccurrence(occurrence(board));
    const second = await repo.upsertOccurrence(occurrence(board));
    expect(second.status).toBe("duplicate");
    expect(await repo.listOccurrences(board.id, board.chatId, 1)).toHaveLength(1);
  });

  it("evicts the oldest live occurrence over quota and still skips non-evicting inserts", async () => {
    const board = await boardWith({ max_active_per_author: 1 });
    const first = await repo.upsertOccurrence(
      occurrence(board, { messageId: 1, evictOverQuota: true }),
    );
    expect(first.status).toBe("inserted");
    expect(
      (
        await repo.upsertOccurrence(
          occurrence(board, {
            messageId: 2,
            canonicalUrl: "https://example.com/item/2",
            evictOverQuota: true,
          }),
        )
      ).status,
    ).toBe("inserted");
    expect((await repo.getPublication(board.id, first.id!))?.visibility).toBe("evicted");
    const catalog = await repo.listCatalog({ boardId: board.id, now: NOW, limit: 10 });
    expect(catalog.items).toHaveLength(1);
    expect(catalog.items[0]?.messageId).toBe(2);

    const skippedBoard = await boardWith({ max_active_per_author: 1 });
    expect((await repo.upsertOccurrence(occurrence(skippedBoard, { messageId: 1 }))).status).toBe(
      "inserted",
    );
    expect(
      (
        await repo.upsertOccurrence(
          occurrence(skippedBoard, {
            messageId: 2,
            canonicalUrl: "https://example.com/item/2",
          }),
        )
      ).status,
    ).toBe("quota");

    const oldBoard = await boardWith({ max_active_per_author: 1 });
    const old = new Date("2020-01-01T00:00:00Z").toISOString();
    expect((await repo.upsertOccurrence(occurrence(oldBoard, { sourceDate: old }))).status).toBe(
      "expired",
    );
    expect(
      (
        await repo.upsertOccurrence(
          occurrence(oldBoard, { messageId: 2, canonicalUrl: "https://example.com/item/2" }),
        )
      ).status,
    ).toBe("inserted");
  });

  it("isolates tenants and dedupes canonical URLs to the newest active occurrence", async () => {
    const a = await boardWith();
    const b = await boardWith();
    const older = new Date("2026-06-01T11:30:00Z").toISOString();
    const newer = new Date("2026-06-01T11:45:00Z").toISOString();
    await repo.upsertOccurrence(occurrence(a, { messageId: 1, sourceDate: older }));
    await repo.upsertOccurrence(occurrence(a, { messageId: 2, sourceDate: newer }));
    await repo.upsertOccurrence(occurrence(b, { messageId: 3 }));

    const aItems = await repo.listCatalog({ boardId: a.id, now: NOW, limit: 10 });
    expect(aItems.items).toHaveLength(1);
    expect(aItems.items[0]?.messageId).toBe(2);
    const bItems = await repo.listCatalog({ boardId: b.id, now: NOW, limit: 10 });
    expect(bItems.items).toHaveLength(1);
    expect(bItems.items[0]?.messageId).toBe(3);
  });

  it("reconciles edits and keeps favorites board-scoped", async () => {
    const board = await boardWith();
    await repo.upsertOccurrence(occurrence(board));
    await repo.upsertOccurrence(
      occurrence(board, { canonicalUrl: "https://example.com/item/keep" }),
    );
    await repo.reconcileEdit(board.id, board.chatId, 1, ["https://example.com/item/keep"], NOW);
    const rows = await repo.listOccurrences(board.id, board.chatId, 1);
    expect(rows.find((row) => row.canonicalUrl.endsWith("/1"))?.visibility).toBe("hidden");
    expect(rows.find((row) => row.canonicalUrl.endsWith("/keep"))?.visibility).toBe("active");

    const publication = rows.find((row) => row.canonicalUrl.endsWith("/keep"))!;
    await repo.addFavorite(board.id, "777", publication.id);
    expect(await repo.listFavorites(board.id, "777", NOW)).toHaveLength(1);
    const other = await boardWith();
    expect(await repo.listFavorites(other.id, "777", NOW)).toHaveLength(0);
  });

  it("versions configuration and rejects stale versions", async () => {
    const board = await boardWith();
    const cfg = { ...board.config, name: "PG Jobs v2" };
    expect(await repo.updateBoardConfig(board.id, 1, cfg, NOW.toISOString())).toEqual({
      version: 2,
    });
    expect(await repo.updateBoardConfig(board.id, 1, cfg, NOW.toISOString())).toBe("conflict");
  });

  it("imports publications idempotently", async () => {
    const board = await boardWith();
    const records: ImportedPublication[] = [
      {
        canonicalUrl: "https://example.com/imported",
        sourceDate: new Date(NOW.getTime() - 60_000).toISOString(),
        visibility: "active",
        sourceStatus: "unknown",
        entity: normalizeEntity("vacancy_v1", { title: "Imported" }),
        authorKey: null,
      },
    ];
    expect(await repo.importPublications(board, records, NOW)).toEqual({
      imported: 1,
      skipped: 0,
    });
    expect(await repo.importPublications(board, records, NOW)).toEqual({
      imported: 0,
      skipped: 1,
    });
    expect(await repo.listAllPublications(board.id)).toHaveLength(1);
  });

  it("binds multiple boards to the same chat/topic", async () => {
    const cfg = config();
    const first = await repo.createBoard({ config: cfg, secret: "a", now: NOW.toISOString() });
    const second = await repo.createBoard({ config: cfg, secret: "b", now: NOW.toISOString() });
    expect(second.id).not.toBe(first.id);
    expect(await repo.findBoardsByChat(cfg.source.chat_id, null)).toHaveLength(2);
  });

  it("applies typed product filters", async () => {
    const cfg = config();
    cfg.entity_schema = "product_v1";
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
      normalizeEntity("product_v1", { title: "A", category: "bikes", currency: "EUR", price_amount: 100 }),
    );
    await add(
      2,
      "https://example.com/b",
      normalizeEntity("product_v1", { title: "B", category: "bikes", currency: "EUR", price_amount: 500 }),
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

  it("leases enrichment jobs with SKIP LOCKED and updates the source", async () => {
    const board = await boardWith();
    const publication = await repo.upsertOccurrence(occurrence(board));
    await repo.enqueueEnrichment({
      boardId: board.id,
      publicationId: publication.id!,
      url: "https://example.com/job",
      now: NOW,
    });
    await repo.enqueueEnrichment({
      boardId: board.id,
      publicationId: publication.id!,
      url: "https://example.com/job",
      now: NOW,
    });

    const job = await repo.leaseJob(NOW, 60_000);
    expect(job?.publicationId).toBe(publication.id);
    expect(await repo.leaseJob(NOW, 60_000)).toBeNull();

    await repo.updatePublicationSource(
      board.id,
      publication.id!,
      normalizeEntity("vacancy_v1", { company: "Acme" }),
      "available",
      NOW,
    );
    await repo.completeJob(job!.id, NOW);

    const after = await repo.getPublication(board.id, publication.id!);
    expect(after?.sourceStatus).toBe("available");
    expect(after?.entity).toMatchObject({ company: "Acme" });
  });

  it("records, deduplicates and refunds billing payments", async () => {
    const board = await boardWith();
    const first = await repo.recordPayment({
      boardId: board.id,
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: `charge-${nextId()}`,
      providerPaymentChargeId: null,
      now: NOW,
    });
    expect(first.status).toBe("recorded");
    if (first.status !== "recorded") throw new Error("payment was not recorded");
    const duplicate = await repo.recordPayment({
      boardId: board.id,
      telegramUserId: "42",
      amount: 100,
      currency: "XTR",
      telegramPaymentChargeId: first.payment.telegramPaymentChargeId,
      providerPaymentChargeId: null,
      now: new Date("2026-06-02T12:00:00Z"),
    });
    expect(duplicate.status).toBe("duplicate");
    const paid = await repo.getBoard(board.id);
    expect(paid?.billingState).toBe("active");
    expect(paid?.billingExpiresAt).toBe("2026-07-01T12:00:00.000Z");
    const refunded = await repo.refundPayment(
      first.payment.telegramPaymentChargeId,
      new Date("2026-06-02T12:00:00Z"),
    );
    expect(refunded?.refundedAt).toBeTruthy();
    const closed = await repo.getBoard(board.id);
    expect(closed?.billingState).toBe("inactive");
    expect(closed?.billingExpiresAt).toBeNull();
  });

  it("upserts subscriptions and leases deduplicated notifications", async () => {
    const board = await boardWith();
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
    expect(await repo.listEnabledSubscriptions(board.id)).toHaveLength(1);

    const publication = await repo.upsertOccurrence(occurrence(board));
    const input = {
      boardId: board.id,
      subscriptionId: saved.id,
      publicationId: publication.id!,
      telegramUserId: "42",
      now: NOW,
    };
    await repo.enqueueNotification(input);
    await repo.enqueueNotification(input);
    const job = await repo.leaseNotification(NOW, 60_000);
    expect(job?.attempts).toBe(1);
    expect(await repo.leaseNotification(NOW, 60_000)).toBeNull();
    await repo.skipJob(job!.id, NOW);
  });
});
