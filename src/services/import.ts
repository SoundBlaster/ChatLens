import { authorKey } from "../domain/author.js";
import { normalizeEntity } from "../domain/templates.js";
import type { Board, ImportRecord } from "../domain/types.js";
import { isAllowedHost, normalizeUrl, UrlError } from "../domain/url.js";
import type { Repository } from "../storage/repository.js";

export interface ImportCounters {
  read: number;
  skipped: number;
  links: number;
  duplicates: number;
  expired: number;
  published: number;
  errors: number;
}

export async function importRecords(
  repo: Repository,
  board: Board,
  records: readonly ImportRecord[],
  now: Date,
): Promise<ImportCounters> {
  const counters: ImportCounters = {
    read: records.length,
    skipped: 0,
    links: 0,
    duplicates: 0,
    expired: 0,
    published: 0,
    errors: 0,
  };

  for (const record of records) {
    const sourceDate = new Date(record.sourceDate);
    if (Number.isNaN(sourceDate.getTime()) || !Number.isInteger(record.messageId)) {
      counters.errors += 1;
      continue;
    }

    const author =
      record.authorId !== undefined && record.authorId !== null
        ? authorKey(board.secret, record.authorId)
        : null;
    const entity = normalizeEntity(board.config.entity_schema, {
      title: record.titleHint ?? null,
    });

    const urls = new Set<string>();
    for (const raw of record.urls) {
      try {
        const normalized = normalizeUrl(raw);
        if (isAllowedHost(normalized.host, board.config.allowed_domains)) {
          urls.add(normalized.canonical);
        }
      } catch (error) {
        if (error instanceof UrlError) continue;
        throw error;
      }
    }

    if (urls.size === 0) {
      counters.skipped += 1;
      continue;
    }
    counters.links += urls.size;

    for (const canonicalUrl of urls) {
      const outcome = await repo.upsertOccurrence({
        board,
        chatId: board.chatId,
        messageId: record.messageId,
        canonicalUrl,
        sourceDate: sourceDate.toISOString(),
        authorKey: author,
        entity,
        now,
      });
      switch (outcome.status) {
        case "inserted":
          counters.published += 1;
          if (outcome.id) {
            await repo.enqueueEnrichment({
              boardId: board.id,
              publicationId: outcome.id,
              url: canonicalUrl,
              now,
            });
          }
          break;
        case "duplicate":
          counters.duplicates += 1;
          break;
        case "expired":
          counters.expired += 1;
          break;
        default:
          counters.skipped += 1;
      }
    }
  }

  return counters;
}
