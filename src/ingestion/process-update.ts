import { authorKey } from "../domain/author.js";
import { normalizeEntity } from "../domain/templates.js";
import type { TelegramMessage, TelegramUpdate } from "../domain/types.js";
import { isAllowedHost, normalizeUrl, UrlError } from "../domain/url.js";
import type { Repository } from "../storage/repository.js";
import { enqueueNotificationsForPublication } from "../services/notify.js";
import { extractLinks } from "./extract.js";

export interface IngestResult {
  matched: boolean;
  inserted: number;
  duplicates: number;
  skipped: number;
  hidden: number;
  edited: boolean;
}

const NO_MATCH: IngestResult = {
  matched: false,
  inserted: 0,
  duplicates: 0,
  skipped: 0,
  hidden: 0,
  edited: false,
};

function titleHint(message: TelegramMessage): string | null {
  const text = (message.text ?? message.caption ?? "").trim();
  if (!text) return null;
  return text.split("\n")[0]?.slice(0, 120) ?? null;
}

export async function processUpdate(
  repo: Repository,
  update: TelegramUpdate,
  now: Date,
): Promise<IngestResult> {
  const edited =
    update.edited_message !== undefined || update.edited_channel_post !== undefined;
  const message =
    update.edited_message ?? update.message ?? update.edited_channel_post ?? update.channel_post;
  if (!message) return NO_MATCH;

  const chatId = String(message.chat.id);
  const topicId =
    message.message_thread_id !== undefined ? String(message.message_thread_id) : null;
  const board = await repo.findBoardByChat(chatId, topicId);
  if (!board) return NO_MATCH;

  const author = message.from ? authorKey(board.secret, message.from.id) : null;
  const hint = titleHint(message);
  const entity = normalizeEntity(board.config.entity_schema, {
    title: hint ?? null,
  });

  const accepted = new Map<string, string>();
  for (const link of extractLinks(message)) {
    try {
      const normalized = normalizeUrl(link.raw);
      if (!isAllowedHost(normalized.host, board.config.allowed_domains)) continue;
      accepted.set(normalized.canonical, normalized.canonical);
    } catch (error) {
      if (error instanceof UrlError) continue;
      throw error;
    }
  }
  const urls = [...accepted.keys()];

  let hidden = 0;
  if (edited) {
    hidden = await repo.reconcileEdit(board.id, chatId, message.message_id, urls, now);
  }

  let inserted = 0;
  let duplicates = 0;
  let skipped = 0;
  for (const canonicalUrl of urls) {
    const outcome = await repo.upsertOccurrence({
      board,
      chatId,
      messageId: message.message_id,
      canonicalUrl,
      sourceDate: new Date(message.date * 1000).toISOString(),
      authorKey: author,
      entity,
      evictOverQuota: true,
      now,
    });
    if (outcome.status === "inserted") {
      inserted += 1;
      if (outcome.id) {
        await repo.enqueueEnrichment({
          boardId: board.id,
          publicationId: outcome.id,
          url: canonicalUrl,
          now,
          notifySubscriptions: true,
        });
        await enqueueNotificationsForPublication(repo, board.id, outcome.id, now);
      }
    } else if (outcome.status === "duplicate") duplicates += 1;
    else skipped += 1;
  }

  return { matched: true, inserted, duplicates, skipped, hidden, edited };
}
