import type { TelegramUpdate } from "../domain/types.js";
import { handleWebhook, type BillingUpdateHandler } from "../ingestion/webhook.js";
import type { Repository } from "../storage/repository.js";
import type { TelegramApi } from "./api.js";

export interface PollingOptions {
  api: Pick<TelegramApi, "getUpdates">;
  repo: Repository;
  instance: string;
  billing?: BillingUpdateHandler;
  now?: () => Date;
  timeoutSeconds?: number;
  retryDelayMs?: number;
  signal?: AbortSignal;
  log?: (line: string) => void;
  onUpdate?: (update: TelegramUpdate) => void;
}

/**
 * Development-friendly ingestion: pull updates with getUpdates instead of a
 * public webhook. Returns when the signal aborts.
 */
export async function runPolling(options: PollingOptions): Promise<void> {
  const now = options.now ?? ((): Date => new Date());
  const timeout = options.timeoutSeconds ?? 25;
  const retryDelay = options.retryDelayMs ?? 2000;
  const log = options.log ?? ((): void => undefined);

  let offset = 0;
  while (!options.signal?.aborted) {
    try {
      const updates = await options.api.getUpdates({ offset, timeout });
      for (const update of updates) {
        if (update.update_id >= offset) offset = update.update_id + 1;
        const outcome = await handleWebhook(
          options.repo,
          options.instance,
          update,
          now(),
          options.billing,
        );
        options.onUpdate?.(update);
        log(
          `telegram update ${update.update_id}: ${
            outcome.duplicate ? "duplicate" : `inserted=${outcome.result?.inserted ?? 0}`
          }`,
        );
      }
    } catch (error) {
      if (options.signal?.aborted) break;
      const message = error instanceof Error ? error.message : String(error);
      log(`telegram polling error: ${message}`);
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
    }
  }
}
