import type { ChatMemberStatus, TelegramApi } from "./api.js";

const MEMBER_STATUSES = new Set<ChatMemberStatus>(["creator", "administrator", "member"]);

export class TelegramMembershipGateway {
  private readonly cache = new Map<string, { status: ChatMemberStatus; expiresAt: number }>();

  constructor(
    private readonly api: Pick<TelegramApi, "getChatMember">,
    private readonly ttlMs = 60_000,
    private readonly clock: () => number = Date.now,
    private readonly retryDelayMs = 100,
  ) {}

  /** Cached membership read; fails closed (null) on any Telegram error. */
  async getStatus(chatId: string, userId: string | number): Promise<ChatMemberStatus | null> {
    const key = `${chatId}:${userId}`;
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > this.clock()) return hit.status;
    return this.fetchAndCache(key, chatId, userId);
  }

  /** Uncached read for administrator writes. */
  async getStatusUncached(
    chatId: string,
    userId: string | number,
  ): Promise<ChatMemberStatus | null> {
    this.cache.delete(`${chatId}:${userId}`);
    return this.fetchAndCache(`${chatId}:${userId}`, chatId, userId);
  }

  private async fetchAndCache(
    key: string,
    chatId: string,
    userId: string | number,
  ): Promise<ChatMemberStatus | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const member = await this.api.getChatMember(chatId, userId);
        this.cache.set(key, { status: member.status, expiresAt: this.clock() + this.ttlMs });
        return member.status;
      } catch {
        if (attempt === 1) return null;
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      }
    }
    return null;
  }
}

export function isMemberStatus(status: ChatMemberStatus | null): boolean {
  return status !== null && MEMBER_STATUSES.has(status);
}

export function isAdminStatus(status: ChatMemberStatus | null): boolean {
  return status === "creator" || status === "administrator";
}
