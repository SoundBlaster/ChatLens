import type { TelegramEntityRef, TelegramMessage } from "../domain/types.js";

export type ExtractedVia = "text" | "text_link" | "caption";

export interface ExtractedLink {
  raw: string;
  via: ExtractedVia;
}

/**
 * Extract URL entities using Telegram's UTF-16 offsets (JavaScript string
 * slicing already operates on UTF-16 code units).
 */
export function extractLinks(message: TelegramMessage): ExtractedLink[] {
  const links: ExtractedLink[] = [];

  const collect = (
    text: string | undefined,
    entities: TelegramEntityRef[] | undefined,
    via: "text" | "caption",
  ): void => {
    if (!text || !entities) return;
    for (const entity of entities) {
      if (entity.type === "text_link" && typeof entity.url === "string") {
        links.push({ raw: entity.url, via: "text_link" });
        continue;
      }
      if (entity.type === "url") {
        const raw = text.slice(entity.offset, entity.offset + entity.length);
        if (raw) links.push({ raw, via });
      }
    }
  };

  collect(message.text, message.entities, "text");
  collect(message.caption, message.caption_entities, "caption");
  return links;
}
