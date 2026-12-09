import { describe, expect, it } from "vitest";
import { matchesSubscriptionFilters } from "../src/domain/subscriptions.js";
import { normalizeEntity } from "../src/domain/templates.js";

describe("subscription filter matching", () => {
  it("matches product fields and ranges", () => {
    const entity = normalizeEntity("product_v1", {
      title: "Desk",
      category: "furniture",
      currency: "USD",
      price_amount: 120,
      condition: "used",
      location: "Berlin",
    });
    expect(
      matchesSubscriptionFilters(entity, "https://example.com/desk", {
        category: "furniture",
        currency: "USD",
        priceMin: 100,
        priceMax: 150,
        location: "Berlin",
      }),
    ).toBe(true);
    expect(
      matchesSubscriptionFilters(entity, "https://example.com/desk", { priceMax: 100 }),
    ).toBe(false);
  });

  it("matches vacancy fields and booleans without coercing null", () => {
    const hybrid = normalizeEntity("vacancy_v1", {
      title: "Engineer",
      company: "Acme",
      remote: null,
      salary_min: 1000,
      salary_max: 2000,
      currency: "USD",
    });
    expect(
      matchesSubscriptionFilters(hybrid, "https://example.com/job", {
        company: "Acme",
        salaryMin: 900,
        salaryMax: 2500,
      }),
    ).toBe(true);
    expect(
      matchesSubscriptionFilters(hybrid, "https://example.com/job", { remote: false }),
    ).toBe(false);
  });

  it("searches canonical URL and entity text", () => {
    const entity = normalizeEntity("vacancy_v1", { title: "Senior Rust Engineer" });
    expect(
      matchesSubscriptionFilters(entity, "https://example.com/jobs/rust", { q: "rust" }),
    ).toBe(true);
    expect(
      matchesSubscriptionFilters(entity, "https://example.com/jobs/rust", { q: "golang" }),
    ).toBe(false);
  });

  it("treats missing values as non-matching", () => {
    const entity = normalizeEntity("product_v1", { title: null });
    expect(
      matchesSubscriptionFilters(entity, "https://example.com/item", { category: "furniture" }),
    ).toBe(false);
    expect(
      matchesSubscriptionFilters(entity, "https://example.com/item", { priceMin: 1 }),
    ).toBe(false);
  });
});
