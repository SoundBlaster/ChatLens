import { createHmac } from "node:crypto";

export function authorKey(secret: string, telegramUserId: string | number): string {
  return createHmac("sha256", secret).update(String(telegramUserId)).digest("hex");
}
