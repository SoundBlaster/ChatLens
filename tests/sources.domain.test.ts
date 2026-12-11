import { describe, expect, it } from "vitest";
import { normalizeEntity } from "../src/domain/templates.js";
import type { SafeFetcher, SafeFetcherOptions } from "../src/sources/adapter.js";
import {
  DomainSourceAdapter,
  isOzonHost,
  isWildberriesHost,
  ozonTitleFromUrl,
  wildberriesProductId,
} from "../src/sources/domain.js";
import type { SafeFetchResult } from "../src/sources/safe-fetch.js";

function fakeFetcher(result: SafeFetchResult | Error): {
  fetcher: SafeFetcher;
  calls: Array<{ url: string; options: SafeFetcherOptions }>;
} {
  const calls: Array<{ url: string; options: SafeFetcherOptions }> = [];
  const fetcher: SafeFetcher = async (url, options) => {
    calls.push({ url, options });
    if (result instanceof Error) throw result;
    return result;
  };
  return { fetcher, calls };
}

const SAFE_REDIRECT: SafeFetchResult = {
  status: 301,
  headers: { location: "https://www.ozon.ru/product/some-item-999/" },
  body: "",
  url: "https://ozon.ru/t/abc",
};

describe("domain adapters", () => {
  it("recognizes Ozon and Wildberries hosts and product paths", () => {
    expect(isOzonHost("ozon.ru")).toBe(true);
    expect(isOzonHost("www.ozon.ru")).toBe(true);
    expect(isOzonHost("notozon.ru")).toBe(false);
    expect(isWildberriesHost("wildberries.ru")).toBe(true);
    expect(isWildberriesHost("www.wildberries.ru")).toBe(true);
    expect(isWildberriesHost("notwildberries.ru")).toBe(false);
    expect(ozonTitleFromUrl("https://www.ozon.ru/product/test-product-12345/")).toBe(
      "Test product",
    );
    expect(wildberriesProductId("https://www.wildberries.ru/catalog/17426551/detail.aspx")).toBe(
      "17426551",
    );
    expect(wildberriesProductId("https://www.wildberries.ru/catalog/")).toBeNull();
  });

  it("derives an Ozon title from a direct product URL without fetching", async () => {
    const { fetcher, calls } = fakeFetcher(SAFE_REDIRECT);
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url: "https://www.ozon.ru/product/test-product-12345/",
      allowedDomains: ["ozon.ru"],
      template: "product_v1",
    });
    expect(calls).toHaveLength(0);
    expect(result.sourceStatus).toBe("unknown");
    expect(result.entity).toMatchObject({
      title: "Test product",
      price_amount: null,
      currency: null,
      category: null,
    });
  });

  it("resolves one Ozon short-link redirect without fetching the product page", async () => {
    const { fetcher, calls } = fakeFetcher(SAFE_REDIRECT);
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url: "https://ozon.ru/t/abc",
      allowedDomains: ["ozon.ru"],
      template: "product_v1",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://ozon.ru/t/abc");
    expect(calls[0]?.options.followRedirects).toBe(false);
    expect(result.sourceStatus).toBe("unknown");
    expect(result.entity).toMatchObject({ title: "Some item", price_amount: null });
  });

  it("replaces an Ozon title hint that contains the URL", async () => {
    const { fetcher } = fakeFetcher(SAFE_REDIRECT);
    const url = "https://ozon.ru/t/abc";
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url,
      allowedDomains: ["ozon.ru"],
      template: "product_v1",
      existingEntity: normalizeEntity("product_v1", { title: `Озон ${url}` }),
    });
    expect(result.entity).toMatchObject({ title: "Some item" });
  });

  it("maps an Ozon short-link 404 to unavailable", async () => {
    const { fetcher } = fakeFetcher({
      status: 404,
      headers: {},
      body: "",
      url: "https://ozon.ru/t/missing",
    });
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url: "https://ozon.ru/t/missing",
      allowedDomains: ["ozon.ru"],
      template: "product_v1",
    });
    expect(result.sourceStatus).toBe("unavailable");
  });

  it("keeps the message title hint when Ozon is blocked", async () => {
    const { fetcher } = fakeFetcher(new Error("anti-bot"));
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url: "https://ozon.ru/t/blocked",
      allowedDomains: ["ozon.ru"],
      template: "product_v1",
      existingEntity: normalizeEntity("product_v1", { title: "Мой заголовок" }),
    });
    expect(result.sourceStatus).toBe("unknown");
    expect(result.entity).toMatchObject({ title: "Мой заголовок", price_amount: null });
  });

  it("does not fetch Wildberries anti-bot pages or catalog APIs", async () => {
    const { fetcher, calls } = fakeFetcher(SAFE_REDIRECT);
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url: "https://www.wildberries.ru/catalog/17426551/detail.aspx",
      allowedDomains: ["wildberries.ru"],
      template: "product_v1",
    });
    expect(calls).toHaveLength(0);
    expect(result.sourceStatus).toBe("unknown");
    expect(result.entity).toMatchObject({
      title: "Wildberries #17426551",
      price_amount: null,
      currency: null,
    });
  });

  it("replaces a Wildberries title hint that contains the URL", async () => {
    const { fetcher } = fakeFetcher(SAFE_REDIRECT);
    const url = "https://www.wildberries.ru/catalog/17426551/detail.aspx";
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url,
      allowedDomains: ["wildberries.ru"],
      template: "product_v1",
      existingEntity: normalizeEntity("product_v1", { title: `WB ${url}` }),
    });
    expect(result.entity).toMatchObject({ title: "Wildberries #17426551" });
  });

  it("replaces a generic Wildberries label hint with the id fallback", async () => {
    const { fetcher } = fakeFetcher(SAFE_REDIRECT);
    const url = "https://www.wildberries.ru/catalog/17426551/detail.aspx";
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url,
      allowedDomains: ["wildberries.ru"],
      template: "product_v1",
      existingEntity: normalizeEntity("product_v1", { title: "Wb" }),
    });
    expect(result.entity).toMatchObject({ title: "Wildberries #17426551" });
  });

  it("replaces a generic Ozon label hint with the slug title", async () => {
    const { fetcher } = fakeFetcher(SAFE_REDIRECT);
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url: "https://www.ozon.ru/product/test-product-12345/",
      allowedDomains: ["ozon.ru"],
      template: "product_v1",
      existingEntity: normalizeEntity("product_v1", { title: "Озон" }),
    });
    expect(result.entity).toMatchObject({ title: "Test product" });
  });

  it("preserves an existing Wildberries title hint", async () => {
    const { fetcher } = fakeFetcher(SAFE_REDIRECT);
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url: "https://www.wildberries.ru/catalog/17426551/detail.aspx",
      allowedDomains: ["wildberries.ru"],
      template: "product_v1",
      existingEntity: normalizeEntity("product_v1", { title: "Кроссовки" }),
    });
    expect(result.entity).toMatchObject({ title: "Кроссовки", price_amount: null });
  });

  it("keeps the generic Open Graph adapter for other hosts", async () => {
    const { fetcher, calls } = fakeFetcher({
      status: 200,
      headers: {},
      body: '<meta property="og:title" content="Generic item">',
      url: "https://example.com/item",
    });
    const result = await new DomainSourceAdapter(fetcher).enrich({
      url: "https://example.com/item",
      allowedDomains: ["example.com"],
      template: "product_v1",
    });
    expect(calls).toHaveLength(1);
    expect(result.sourceStatus).toBe("available");
    expect(result.entity).toMatchObject({ title: "Generic item" });
  });
});
