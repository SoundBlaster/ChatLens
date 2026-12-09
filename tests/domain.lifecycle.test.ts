import { describe, expect, it } from "vitest";
import {
  countsTowardQuota,
  expiresAt,
  initialVisibility,
  isCatalogVisible,
  isExpired,
} from "../src/domain/lifecycle.js";

const source = new Date("2026-01-01T00:00:00Z");

describe("TTL and lifecycle", () => {
  it("expires exactly at the boundary, not after it", () => {
    const expires = expiresAt(source, 60);
    expect(expires.toISOString()).toBe("2026-01-01T00:01:00.000Z");
    expect(isExpired(expires, new Date("2026-01-01T00:00:59Z"))).toBe(false);
    expect(isExpired(expires, new Date("2026-01-01T00:01:00Z"))).toBe(true);
  });

  it("uses manual moderation to create pending records", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const expires = expiresAt(source, 60);
    expect(initialVisibility("manual", expires, now)).toBe("pending");
    expect(initialVisibility("automatic", expires, now)).toBe("active");
  });

  it("marks already-expired imports as expired", () => {
    const now = new Date("2026-01-02T00:00:00Z");
    expect(initialVisibility("automatic", expiresAt(source, 60), now)).toBe("expired");
  });

  it("hides unavailable and expired records from the catalog", () => {
    const expires = expiresAt(source, 60);
    const now = new Date("2026-01-01T00:00:30Z");
    expect(
      isCatalogVisible({ visibility: "active", sourceStatus: "available", expiresAt: expires }, now),
    ).toBe(true);
    expect(
      isCatalogVisible({ visibility: "active", sourceStatus: "unavailable", expiresAt: expires }, now),
    ).toBe(false);
    expect(
      isCatalogVisible(
        { visibility: "active", sourceStatus: "available", expiresAt: expires },
        new Date("2026-01-01T00:01:00Z"),
      ),
    ).toBe(false);
  });

  it("does not count expired records toward quota", () => {
    const expires = expiresAt(source, 60);
    expect(
      countsTowardQuota({ visibility: "active", expiresAt: expires }, new Date("2026-01-01T00:00:30Z")),
    ).toBe(true);
    expect(
      countsTowardQuota({ visibility: "active", expiresAt: expires }, new Date("2026-01-01T00:01:00Z")),
    ).toBe(false);
    expect(
      countsTowardQuota({ visibility: "hidden", expiresAt: expires }, new Date("2026-01-01T00:00:30Z")),
    ).toBe(false);
  });
});
