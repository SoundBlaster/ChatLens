import { describe, expect, it } from "vitest";
import { isAllowedHost, normalizeUrl, UrlError } from "../src/domain/url.js";

describe("normalizeUrl", () => {
  it("lowercases the host and strips known tracking parameters", () => {
    const result = normalizeUrl(
      "https://Example.COM/Path?utm_source=x&utm_medium=y&fbclid=z&q=keep#frag",
    );
    expect(result.host).toBe("example.com");
    expect(result.canonical).toBe("https://example.com/Path?q=keep");
  });

  it("preserves semantic query and normalizes its order", () => {
    const a = normalizeUrl("https://shop.example/item?b=2&a=1");
    const b = normalizeUrl("https://shop.example/item?a=1&b=2");
    expect(a.canonical).toBe("https://shop.example/item?a=1&b=2");
    expect(a.canonical).toBe(b.canonical);
  });

  it("rejects non-https, credentials and nonstandard ports", () => {
    expect(() => normalizeUrl("http://example.com/x")).toThrow(UrlError);
    expect(() => normalizeUrl("https://user:pass@example.com/x")).toThrow(UrlError);
    expect(() => normalizeUrl("https://example.com:8443/x")).toThrow(UrlError);
  });

  it("keeps the default https port as canonical", () => {
    expect(normalizeUrl("https://example.com:443/x").canonical).toBe(
      "https://example.com/x",
    );
  });
});

describe("isAllowedHost", () => {
  it("allows exact and explicitly subdomain hosts only", () => {
    expect(isAllowedHost("hh.ru", ["hh.ru"])).toBe(true);
    expect(isAllowedHost("m.hh.ru", ["hh.ru"])).toBe(true);
    expect(isAllowedHost("evil-hh.ru", ["hh.ru"])).toBe(false);
    expect(isAllowedHost("hh.ru.evil.com", ["hh.ru"])).toBe(false);
  });
});
