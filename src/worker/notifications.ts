import { isMemberStatus } from "../telegram/membership.js";
import type { ChatMemberStatus } from "../telegram/api.js";
import type { Listing, Repository } from "../storage/repository.js";

export interface NotificationDelivery {
  send(telegramUserId: string, text: string): Promise<void>;
}

export interface NotificationMembership {
  getStatusUncached(chatId: string, userId: string | number): Promise<ChatMemberStatus | null>;
}

export interface NotificationWorkerOptions {
  repo: Repository;
  delivery: NotificationDelivery;
  membership?: NotificationMembership;
  now?: () => Date;
  leaseMs?: number;
  pollIntervalMs?: number;
  maxAttempts?: number;
  signal?: AbortSignal;
  log?: (line: string) => void;
}

export type NotificationOutcome = "idle" | "sent" | "skipped" | "retried" | "failed";

function notificationText(listing: Listing): string {
  const title = (listing.entity as unknown as Record<string, unknown>)["title"];
  const label = typeof title === "string" && title.trim() ? title.trim() : "Новая запись";
  return `${label}\n${listing.canonicalUrl}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function processNextNotification(
  options: NotificationWorkerOptions,
): Promise<NotificationOutcome> {
  const clock = options.now ?? ((): Date => new Date());
  const leaseMs = options.leaseMs ?? 60_000;
  const maxAttempts = options.maxAttempts ?? 5;
  const log = options.log ?? ((): void => undefined);

  const job = await options.repo.leaseNotification(clock(), leaseMs);
  if (!job) return "idle";
  const at = clock();

  const retryOrFail = async (reason: string): Promise<NotificationOutcome> => {
    if (job.attempts >= maxAttempts) {
      await options.repo.failJob(job.id, at);
      log(`notification ${job.publicationId} -> failed: ${reason}`);
      return "failed";
    }
    const delay = Math.min(60_000, 1000 * 2 ** job.attempts);
    await options.repo.retryJob(job.id, new Date(at.getTime() + delay));
    log(`notification ${job.publicationId} -> retry in ${delay}ms: ${reason}`);
    return "retried";
  };

  const board = await options.repo.getBoard(job.boardId);
  if (!board) {
    await options.repo.failJob(job.id, at);
    log(`notification ${job.publicationId} -> failed (board missing)`);
    return "failed";
  }

  const subscription = await options.repo.getSubscription(board.id, job.subscriptionId);
  if (
    !subscription ||
    !subscription.enabled ||
    subscription.telegramUserId !== job.telegramUserId
  ) {
    await options.repo.skipJob(job.id, at);
    log(`notification ${job.publicationId} -> skipped (subscription inactive)`);
    return "skipped";
  }

  const publication = await options.repo.getPublication(board.id, job.publicationId);
  if (
    !publication ||
    publication.visibility !== "active" ||
    publication.sourceStatus === "unavailable" ||
    Date.parse(publication.expiresAt) <= at.getTime()
  ) {
    await options.repo.skipJob(job.id, at);
    log(`notification ${job.publicationId} -> skipped (listing not visible)`);
    return "skipped";
  }

  if (board.config.access !== "public") {
    if (!options.membership) {
      await options.repo.skipJob(job.id, at);
      log(`notification ${job.publicationId} -> skipped (membership gateway missing)`);
      return "skipped";
    }
    const status = await options.membership.getStatusUncached(
      board.chatId,
      job.telegramUserId,
    );
    if (status === null) {
      return retryOrFail("membership check unavailable");
    }
    if (!isMemberStatus(status)) {
      await options.repo.skipJob(job.id, at);
      log(`notification ${job.publicationId} -> skipped (membership revoked)`);
      return "skipped";
    }
  }

  try {
    await options.delivery.send(job.telegramUserId, notificationText(publication));
    await options.repo.completeJob(job.id, at);
    log(`notification ${job.publicationId} -> sent`);
    return "sent";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return retryOrFail(message);
  }
}

export async function runNotificationWorker(
  options: NotificationWorkerOptions,
): Promise<void> {
  const pollInterval = options.pollIntervalMs ?? 1000;
  while (!options.signal?.aborted) {
    const outcome = await processNextNotification(options);
    if (outcome === "idle") await sleep(pollInterval);
  }
}
