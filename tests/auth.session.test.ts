import { describe, expect, it } from "vitest";
import { SessionService } from "../src/auth/session.js";

describe("SessionService", () => {
  it("issues a token that verifies within the ttl", () => {
    const service = new SessionService("secret", 3600, () => 1000);
    const { token, expiresAt } = service.issue(42);
    expect(expiresAt).toBe(new Date((1000 + 3600) * 1000).toISOString());
    expect(service.verify(token)).toBe(42);
  });

  it("rejects tampered tokens", () => {
    const service = new SessionService("secret", 3600, () => 1000);
    const { token } = service.issue(42);
    const [body] = token.split(".");
    expect(service.verify(`${body}.deadbeef`)).toBeNull();
    expect(service.verify("not-a-token")).toBeNull();
  });

  it("rejects expired tokens", () => {
    let clock = 1000;
    const service = new SessionService("secret", 60, () => clock);
    const { token } = service.issue(42);
    clock += 61;
    expect(service.verify(token)).toBeNull();
  });

  it("rejects tokens signed with another secret", () => {
    const a = new SessionService("a", 3600, () => 1000).issue(42);
    const b = new SessionService("b", 3600, () => 1000);
    expect(b.verify(a.token)).toBeNull();
  });
});
