import type { TelegramUpdate } from "../domain/types.js";
import type { Repository } from "../storage/repository.js";
import { processUpdate, type IngestResult } from "./process-update.js";

export interface WebhookOutcome {
  duplicate: boolean;
  result: IngestResult | null;
}

function minimalPayload(update: TelegramUpdate): Record<string, unknown> {
  const message =
    update.edited_message ??
    update.message ??
    update.edited_channel_post ??
    update.channel_post;
  return {
    update_id: update.update_id,
    chat_id: message ? String(message.chat.id) : null,
    message_id: message ? message.message_id : null,
  };
}

export async function handleWebhook(
  repo: Repository,
  botInstanceId: string,
  update: TelegramUpdate,
  now: Date,
): Promise<WebhookOutcome> {
  const { duplicate } = await repo.recordEvent(botInstanceId, update.update_id, minimalPayload(update));
  if (duplicate) return { duplicate: true, result: null };
  return { duplicate: false, result: await processUpdate(repo, update, now) };
}
