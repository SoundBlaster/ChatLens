import { describe, expect, it } from "vitest";
import { FixedWindowRateLimiter } from "../src/rate-limit.js";

describe("fixed-window rate limiter", () => {
  it("allows requests up to the limit and rejects the next one", () => {
    let clock = 1_000;
    const limiter = new FixedWindowRateLimiter(() => clock);
    const policy = { limit: 2, windowMs: 60_000 };

    expect(limiter.consume("client", policy)).toMatchObject({
      allowed: true,
      remaining: 1,
    });
    expect(limiter.consume("client", policy)).toMatchObject({
      allowed: true,
      remaining: 0,
    });
    expect(limiter.consume("client", policy)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    });
  });

  it("resets after the window and isolates keys", () => {
    let clock = 1_000;
    const limiter = new FixedWindowRateLimiter(() => clock);
    const policy = { limit: 1, windowMs: 1_000 };

    expect(limiter.consume("a", policy).allowed).toBe(true);
    expect(limiter.consume("a", policy).allowed).toBe(false);
    expect(limiter.consume("b", policy).allowed).toBe(true);

    clock += 1_000;
    expect(limiter.consume("a", policy)).toMatchObject({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });
  });

  it("disables limiting for a non-positive policy", () => {
    const limiter = new FixedWindowRateLimiter(() => 0);
    expect(limiter.consume("client", { limit: 0, windowMs: 1_000 }).allowed).toBe(true);
    expect(limiter.consume("client", { limit: 1, windowMs: 0 }).allowed).toBe(true);
  });
});
