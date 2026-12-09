import { describe, expect, it } from "vitest";
import { ConfigError, validateConfig } from "../src/domain/config.js";

const base = {
  schema_version: 1,
  name: "Community Jobs",
  source: { chat_id: "-1001234567890", topic_id: null },
  access: "members",
  entity_schema: "vacancy_v1",
  allowed_domains: ["hh.ru"],
  publication: {
    ttl_seconds: 2592000,
    max_active_per_author: 5,
    moderation: "automatic",
    anonymous: true,
  },
};

describe("validateConfig", () => {
  it("accepts a valid config and lowercases domains", () => {
    const config = validateConfig({ ...base, allowed_domains: ["HH.RU"] });
    expect(config.allowed_domains).toEqual(["hh.ru"]);
    expect(config.entity_schema).toBe("vacancy_v1");
  });

  it("rejects unknown fields", () => {
    expect(() => validateConfig({ ...base, surprise: true })).toThrow(ConfigError);
  });

  it("rejects TTL <= 0", () => {
    expect(() =>
      validateConfig({ ...base, publication: { ...base.publication, ttl_seconds: 0 } }),
    ).toThrow(/ttl_seconds/);
  });

  it("rejects quota < 1", () => {
    expect(() =>
      validateConfig({
        ...base,
        publication: { ...base.publication, max_active_per_author: 0 },
      }),
    ).toThrow(/max_active_per_author/);
  });

  it("rejects an invalid allowed domain", () => {
    expect(() => validateConfig({ ...base, allowed_domains: ["not a domain"] })).toThrow(
      /allowed_domains/,
    );
  });
});
