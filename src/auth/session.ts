import { createHmac, timingSafeEqual } from "node:crypto";

export interface IssuedSession {
  token: string;
  expiresAt: string;
}

interface SessionPayload {
  uid: number;
  exp: number;
}

/**
 * Compact bearer session: base64url(payload).base64url(hmac).
 * Default lifetime is one hour (see AGENTS/defaults).
 */
export class SessionService {
  constructor(
    private readonly secret: string,
    private readonly ttlSeconds = 3600,
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  issue(userId: number): IssuedSession {
    const exp = this.now() + this.ttlSeconds;
    const payload: SessionPayload = { uid: userId, exp };
    const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    return { token: `${body}.${this.sign(body)}`, expiresAt: new Date(exp * 1000).toISOString() };
  }

  verify(token: string): number | null {
    const [body, signature] = token.split(".");
    if (!body || !signature) return null;
    const expected = this.sign(body);
    const provided = Buffer.from(signature);
    const wanted = Buffer.from(expected);
    if (provided.length !== wanted.length || !timingSafeEqual(provided, wanted)) return null;
    try {
      const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
      if (typeof payload.uid !== "number" || typeof payload.exp !== "number") return null;
      if (payload.exp <= this.now()) return null;
      return payload.uid;
    } catch {
      return null;
    }
  }

  private sign(body: string): string {
    return createHmac("sha256", this.secret).update(body).digest("base64url");
  }
}
