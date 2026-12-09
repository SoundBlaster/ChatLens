import type { Entity, Template } from "./types.js";

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function asStringList(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return null;
  return value as string[];
}

export function normalizeEntity(template: Template, raw: unknown): Entity {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (template === "product_v1") {
    return {
      title: asString(value.title),
      price_amount: asNumber(value.price_amount),
      currency: asString(value.currency),
      category: asString(value.category),
      condition: asString(value.condition),
      location: asString(value.location),
      image_url: asString(value.image_url),
    };
  }
  return {
    title: asString(value.title),
    company: asString(value.company),
    salary_min: asNumber(value.salary_min),
    salary_max: asNumber(value.salary_max),
    currency: asString(value.currency),
    remote: asBoolean(value.remote),
    seniority: asString(value.seniority),
    skills: asStringList(value.skills),
    location: asString(value.location),
  };
}
