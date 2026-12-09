import { describe, expect, it } from "vitest";
import type { ChatMember } from "../src/telegram/api.js";
import {
  isAdminStatus,
  isMemberStatus,
  TelegramMembershipGateway,
} from "../src/telegram/membership.js";

function apiReturning(member: ChatMember) {
  const calls: Array<[string, string | number]> = [];
  return {
    calls,
    api: {
      getChatMember: async (chatId: string, userId: string | number) => {
        calls.push([chatId, userId]);
        return member;
      },
    },
  };
}

describe("TelegramMembershipGateway", () => {
  it("caches reads for the ttl window", async () => {
    let now = 1_000;
    const { api, calls } = apiReturning({ status: "member" });
    const gateway = new TelegramMembershipGateway(api, 60_000, () => now);

    expect(await gateway.getStatus("-1001", 42)).toBe("member");
    now += 30_000;
    expect(await gateway.getStatus("-1001", 42)).toBe("member");
    expect(calls).toHaveLength(1);

    now += 40_000;
    expect(await gateway.getStatus("-1001", 42)).toBe("member");
    expect(calls).toHaveLength(2);
  });

  it("bypasses the cache for administrator writes", async () => {
    const { api, calls } = apiReturning({ status: "administrator" });
    const gateway = new TelegramMembershipGateway(api, 60_000, () => 0);
    await gateway.getStatus("-1001", 42);
    await gateway.getStatusUncached("-1001", 42);
    expect(calls).toHaveLength(2);
  });

  it("retries a transient Telegram error once", async () => {
    let calls = 0;
    const gateway = new TelegramMembershipGateway(
      {
        getChatMember: async () => {
          calls += 1;
          if (calls === 1) throw new Error("timeout");
          return { status: "creator" };
        },
      },
      60_000,
      () => 0,
      0,
    );
    expect(await gateway.getStatusUncached("-1001", 42)).toBe("creator");
    expect(calls).toBe(2);
  });

  it("fails closed on Telegram errors", async () => {
    const gateway = new TelegramMembershipGateway(
      {
        getChatMember: async () => {
          throw new Error("network");
        },
      },
      60_000,
      () => 0,
      0,
    );
    expect(await gateway.getStatus("-1001", 42)).toBeNull();
    expect(isMemberStatus(null)).toBe(false);
  });

  it("classifies membership and admin statuses", () => {
    expect(isMemberStatus("member")).toBe(true);
    expect(isMemberStatus("creator")).toBe(true);
    expect(isMemberStatus("left")).toBe(false);
    expect(isAdminStatus("administrator")).toBe(true);
    expect(isAdminStatus("member")).toBe(false);
  });
});
