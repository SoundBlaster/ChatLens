import { describe, expect, it } from "vitest";
import { authorKey } from "../src/domain/author.js";
import { normalizeEntity } from "../src/domain/templates.js";
import type { BoardConfig } from "../src/domain/types.js";
import { SqliteRepository } from "../src/storage/sqlite.js";
import type { EnrichRequest, SourceAdapter } from "../src/sources/adapter.js";
import { processNextJob } from "../src/worker/enrichment.js";

const NOW = new Date("2026-06-01T12:00:00Z");

function config(): BoardConfig {
  return {
    schema_version: 1,
    name: "Worker",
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
  const board = await repo.createBoard({ config: config(), secret: "s", now: NOW.toISOString() });
  const outcome = await repo.upsertOccurrence({
    board,
    chatId: board.chatId,
    messageId: 1,
    canonicalUrl: "https://example.com/job",
    sourceDate: NOW.toISOString(),
    authorKey: authorKey(board.secret, 42),
    entity: normalizeEntity("vacancy_v1", { title: "From message" }),
    now: NOW,
  });
  await repo.enqueueEnrichment({
    boardId: board.id,
    publicationId: outcome.id!,
    url: "https://example.com/job",
    now: NOW,
  });
  return { repo, board, publicationId: outcome.id! };
}

describe("enrichment worker", () => {
  it("merges extracted metadata into the publication and marks it available", async () => {
    const { repo, board, publicationId } = await setup();
    const adapter: SourceAdapter = {
      enrich: async () => ({
        sourceStatus: "available",
        entity: normalizeEntity("vacancy_v1", {
          company: "Acme",
          salary_min: 1000,
          currency: "USD",
          remote: true,
        }),
      }),
    };
    const outcome = await processNextJob({ repo, adapter, now: () => NOW });
    expect(outcome).toBe("processed");
    const publication = await repo.getPublication(board.id, publicationId);
    expect(publication?.sourceStatus).toBe("available");
    expect(publication?.entity).toMatchObject({
      title: "From message",
      company: "Acme",
      salary_min: 1000,
      currency: "USD",
      remote: true,
    });
  });

  it("passes the existing entity to the adapter", async () => {
    const { repo } = await setup();
    let received: EnrichRequest | undefined;
    const adapter: SourceAdapter = {
      enrich: async (request) => {
        received = request;
        return {
          sourceStatus: "unknown",
          entity: normalizeEntity("vacancy_v1", {}),
        };
      },
    };
    expect(await processNextJob({ repo, adapter, now: () => NOW })).toBe("processed");
    expect(received?.existingEntity).toMatchObject({ title: "From message" });
  });

  it("retries on error and eventually fails after max attempts", async () => {
    const { repo } = await setup();
    const adapter: SourceAdapter = {
      enrich: async () => {
        throw new Error("boom");
      },
    };
    let clock = NOW.getTime();
    const now = () => new Date(clock);

    expect(await processNextJob({ repo, adapter, now, maxAttempts: 3 })).toBe("retried");
    clock += 5000;
    expect(await processNextJob({ repo, adapter, now, maxAttempts: 3 })).toBe("retried");
    clock += 10000;
    expect(await processNextJob({ repo, adapter, now, maxAttempts: 3 })).toBe("failed");
  });

  it("returns idle when there are no jobs", async () => {
    const repo = new SqliteRepository();
    const adapter: SourceAdapter = { enrich: async () => ({ sourceStatus: "unknown", entity: normalizeEntity("vacancy_v1", {}) }) };
    expect(await processNextJob({ repo, adapter, now: () => NOW })).toBe("idle");
  });
});
