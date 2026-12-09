import { describe, expect, it } from "vitest";
import { normalizeEntity } from "../src/domain/templates.js";

describe("normalizeEntity", () => {
  it("keeps unknown product values as null, never 0 or false", () => {
    const entity = normalizeEntity("product_v1", { title: "Bike" });
    expect(entity).toMatchObject({
      title: "Bike",
      price_amount: null,
      currency: null,
      category: null,
      condition: null,
      location: null,
      image_url: null,
    });
  });

  it("keeps unknown vacancy values as null and preserves skills", () => {
    const entity = normalizeEntity("vacancy_v1", {
      title: "Backend",
      remote: true,
      skills: ["TypeScript", "SQL"],
    });
    expect(entity).toMatchObject({
      title: "Backend",
      remote: true,
      skills: ["TypeScript", "SQL"],
      salary_min: null,
      salary_max: null,
      company: null,
    });
  });

  it("drops wrong-typed values and never merges currencies", () => {
    const entity = normalizeEntity("vacancy_v1", {
      salary_min: "many",
      salary_max: 100,
      currency: "USD",
      skills: "TypeScript",
    });
    expect(entity).toMatchObject({
      salary_min: null,
      salary_max: 100,
      currency: "USD",
      skills: null,
    });
  });

  it("ignores unknown fields entirely", () => {
    const entity = normalizeEntity("product_v1", { title: "X", bogus: 1 });
    expect(entity).not.toHaveProperty("bogus");
  });
});
