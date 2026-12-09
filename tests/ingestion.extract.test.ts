import { describe, expect, it } from "vitest";
import { extractLinks } from "../src/ingestion/extract.js";
import type { TelegramMessage } from "../src/domain/types.js";

function message(overrides: Partial<TelegramMessage>): TelegramMessage {
  return { message_id: 1, date: 0, chat: { id: 1 }, ...overrides };
}

describe("extractLinks", () => {
  it("uses UTF-16 offsets and handles emoji before a URL entity", () => {
    const text = "😀 https://example.com/a";
    const url = "https://example.com/a";
    const offset = text.indexOf(url);
    const links = extractLinks(
      message({ text, entities: [{ type: "url", offset, length: url.length }] }),
    );
    expect(links).toEqual([{ raw: url, via: "text" }]);
  });

  it("extracts text_link targets and caption entities", () => {
    const links = extractLinks(
      message({
        text: "apply here",
        entities: [
          { type: "text_link", offset: 0, length: 5, url: "https://example.com/apply" },
        ],
        caption: "see https://example.com/pic",
        caption_entities: [
          { type: "url", offset: 4, length: "https://example.com/pic".length },
        ],
      }),
    );
    expect(links).toEqual([
      { raw: "https://example.com/apply", via: "text_link" },
      { raw: "https://example.com/pic", via: "caption" },
    ]);
  });

  it("ignores non-URL entities", () => {
    const links = extractLinks(
      message({ text: "hello", entities: [{ type: "bold", offset: 0, length: 5 }] }),
    );
    expect(links).toEqual([]);
  });
});
