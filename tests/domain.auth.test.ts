import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { InitDataError, verifyInitData } from "../src/domain/auth.js";
import { authorKey } from "../src/domain/author.js";

const BOT_TOKEN = "123456:TEST-token";

function signInitData(fields: Record<string, string>, botToken = BOT_TOKEN): string {
  const params = new URLSearchParams(fields);
  const pairs: string[] = [];
  for (const [key, value] of params) pairs.push(`${key}=${value}`);
  pairs.sort();
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secret).update(pairs.join("\n")).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

describe("verifyInitData", () => {
  const now = new Date("2026-01-01T00:05:00Z");
  const fields = {
    auth_date: String(Math.floor(new Date("2026-01-01T00:04:00Z").getTime() / 1000)),
    user: JSON.stringify({ id: 42, username: "egor" }),
  };

  it("accepts valid initData", () => {
    const result = verifyInitData(signInitData(fields), BOT_TOKEN, now);
    expect(result.user).toEqual({ id: 42, username: "egor" });
  });

  it("rejects forged initData", () => {
    const forged = signInitData(fields, "999:OTHER-token");
    expect(() => verifyInitData(forged, BOT_TOKEN, now)).toThrow(InitDataError);
  });

  it("rejects stale initData older than 300 seconds", () => {
    const stale = signInitData({
      ...fields,
      auth_date: String(Math.floor(new Date("2025-12-31T23:00:00Z").getTime() / 1000)),
    });
    expect(() => verifyInitData(stale, BOT_TOKEN, now)).toThrow(/stale/);
  });

  it("rejects tampered fields", () => {
    const valid = signInitData(fields);
    const params = new URLSearchParams(valid);
    params.set("auth_date", "9999999999");
    expect(() => verifyInitData(params.toString(), BOT_TOKEN, now)).toThrow(/hash mismatch/);
  });
});

describe("authorKey", () => {
  it("is deterministic per board secret", () => {
    expect(authorKey("secret-a", 42)).toBe(authorKey("secret-a", "42"));
    expect(authorKey("secret-a", 42)).not.toBe(authorKey("secret-b", 42));
  });
});
