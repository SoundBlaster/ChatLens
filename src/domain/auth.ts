import { createHmac, timingSafeEqual } from "node:crypto";

export interface InitDataUser {
  id: number;
  username?: string;
}

export class InitDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InitDataError";
  }
}

export interface VerifiedInitData {
  user: InitDataUser | null;
  authDate: Date;
}

function hmacHex(key: string, data: string): string {
  return createHmac("sha256", key).update(data).digest("hex");
}

/**
 * Validate Telegram Mini App initData with the official HMAC procedure.
 * secret_key = HMAC_SHA256(key="WebAppData", data=bot_token)
 * hash       = hex(HMAC_SHA256(key=secret_key, data=data_check_string))
 */
export function verifyInitData(
  initData: string,
  botToken: string,
  now: Date,
  maxAgeSeconds = 300,
): VerifiedInitData {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) throw new InitDataError("missing hash");
  params.delete("hash");

  const pairs: string[] = [];
  for (const [key, value] of params) pairs.push(`${key}=${value}`);
  pairs.sort();
  const dataCheckString = pairs.join("\n");

  const secretKey = Buffer.from(hmacHex("WebAppData", botToken), "hex");
  const computed = createHmac("sha256", secretKey).update(dataCheckString).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(hash, "hex");
  } catch {
    throw new InitDataError("invalid hash encoding");
  }
  if (provided.length !== computed.length || !timingSafeEqual(provided, computed)) {
    throw new InitDataError("hash mismatch");
  }

  const authDateRaw = params.get("auth_date");
  if (!authDateRaw) throw new InitDataError("missing auth_date");
  const authDateSeconds = Number(authDateRaw);
  if (!Number.isInteger(authDateSeconds)) throw new InitDataError("invalid auth_date");

  const ageSeconds = (now.getTime() - authDateSeconds * 1000) / 1000;
  if (ageSeconds > maxAgeSeconds) throw new InitDataError("initData is stale");
  if (ageSeconds < -60) throw new InitDataError("initData auth_date is in the future");

  let user: InitDataUser | null = null;
  const userRaw = params.get("user");
  if (userRaw !== null) {
    try {
      const parsed = JSON.parse(userRaw) as { id?: unknown; username?: unknown };
      if (typeof parsed.id !== "number") throw new Error("missing id");
      user = {
        id: parsed.id,
        ...(typeof parsed.username === "string" ? { username: parsed.username } : {}),
      };
    } catch {
      throw new InitDataError("invalid user payload");
    }
  }

  return { user, authDate: new Date(authDateSeconds * 1000) };
}
