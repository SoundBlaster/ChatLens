import type { ModerationMode, SourceStatus, Visibility } from "./types.js";

export function expiresAt(sourceDate: Date, ttlSeconds: number): Date {
  return new Date(sourceDate.getTime() + ttlSeconds * 1000);
}

export function isExpired(expires: Date, now: Date): boolean {
  return expires.getTime() <= now.getTime();
}

export function initialVisibility(
  moderation: ModerationMode,
  expires: Date,
  now: Date,
): Visibility {
  if (isExpired(expires, now)) return "expired";
  return moderation === "manual" ? "pending" : "active";
}

export interface VisibilityFacts {
  visibility: Visibility;
  sourceStatus: SourceStatus;
  expiresAt: Date;
}

export function isCatalogVisible(facts: VisibilityFacts, now: Date): boolean {
  return (
    facts.visibility === "active" &&
    facts.sourceStatus !== "unavailable" &&
    !isExpired(facts.expiresAt, now)
  );
}

export function countsTowardQuota(
  facts: { visibility: Visibility; expiresAt: Date },
  now: Date,
): boolean {
  return (
    (facts.visibility === "active" || facts.visibility === "pending") &&
    !isExpired(facts.expiresAt, now)
  );
}
