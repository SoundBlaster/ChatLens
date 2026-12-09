import { matchesSubscriptionFilters } from "../domain/subscriptions.js";
import type { Repository } from "../storage/repository.js";

export async function enqueueNotificationsForPublication(
  repo: Repository,
  boardId: string,
  publicationId: string,
  now: Date,
): Promise<number> {
  const publication = await repo.getPublication(boardId, publicationId);
  if (!publication) return 0;
  if (publication.visibility !== "active" || publication.sourceStatus === "unavailable") return 0;
  if (Date.parse(publication.expiresAt) <= now.getTime()) return 0;

  const subscriptions = await repo.listEnabledSubscriptions(boardId);
  let enqueued = 0;
  for (const subscription of subscriptions) {
    if (
      !matchesSubscriptionFilters(
        publication.entity,
        publication.canonicalUrl,
        subscription.filter,
      )
    ) {
      continue;
    }
    await repo.enqueueNotification({
      boardId,
      subscriptionId: subscription.id,
      publicationId: publication.id,
      telegramUserId: subscription.telegramUserId,
      now,
    });
    enqueued += 1;
  }
  return enqueued;
}
