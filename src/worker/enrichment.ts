import type { Entity } from "../domain/types.js";
import type { SourceAdapter } from "../sources/adapter.js";
import { enqueueNotificationsForPublication } from "../services/notify.js";
import type { Repository } from "../storage/repository.js";

export interface EnrichmentWorkerOptions {
  repo: Repository;
  adapter: SourceAdapter;
  now?: () => Date;
  leaseMs?: number;
  pollIntervalMs?: number;
  maxAttempts?: number;
  signal?: AbortSignal;
  log?: (line: string) => void;
}

export type JobOutcome = "idle" | "processed" | "retried" | "failed";

function mergeEntity(existing: Entity, extracted: Entity): Entity {
  const merged: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(extracted)) {
    if (value !== null) merged[key] = value;
  }
  return merged as unknown as Entity;
}

function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return "url";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function processNextJob(
  options: EnrichmentWorkerOptions,
): Promise<JobOutcome> {
  const now = options.now ?? ((): Date => new Date());
  const leaseMs = options.leaseMs ?? 60_000;
  const maxAttempts = options.maxAttempts ?? 3;
  const log = options.log ?? ((): void => undefined);

  const job = await options.repo.leaseJob(now(), leaseMs);
  if (!job) return "idle";

  const board = await options.repo.getBoard(job.boardId);
  if (!board) {
    await options.repo.failJob(job.id, now());
    log(`enrichment ${hostOf(job.url)} -> skipped (board missing)`);
    return "failed";
  }

  try {
    const publication = await options.repo.getPublication(job.boardId, job.publicationId);
    const result = await options.adapter.enrich({
      url: job.url,
      allowedDomains: board.config.allowed_domains,
      template: board.config.entity_schema,
      ...(publication ? { existingEntity: publication.entity } : {}),
    });
    const entity = publication
      ? mergeEntity(publication.entity, result.entity)
      : result.entity;
    await options.repo.updatePublicationSource(
      board.id,
      job.publicationId,
      entity,
      result.sourceStatus,
      now(),
    );
    if (job.notifySubscriptions) {
      await enqueueNotificationsForPublication(
        options.repo,
        board.id,
        job.publicationId,
        now(),
      );
    }
    await options.repo.completeJob(job.id, now());
    log(`enrichment ${hostOf(job.url)} -> ${result.sourceStatus}`);
    return "processed";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (job.attempts >= maxAttempts) {
      await options.repo.failJob(job.id, now());
      log(`enrichment ${hostOf(job.url)} -> failed: ${message}`);
      return "failed";
    }
    const delay = Math.min(60_000, 1000 * 2 ** job.attempts);
    await options.repo.retryJob(job.id, new Date(now().getTime() + delay));
    log(`enrichment ${hostOf(job.url)} -> retry in ${delay}ms: ${message}`);
    return "retried";
  }
}

export async function runWorker(options: EnrichmentWorkerOptions): Promise<void> {
  const pollInterval = options.pollIntervalMs ?? 1000;
  while (!options.signal?.aborted) {
    const outcome = await processNextJob(options);
    if (outcome === "idle") await sleep(pollInterval);
  }
}
