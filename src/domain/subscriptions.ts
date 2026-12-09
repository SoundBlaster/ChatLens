import type { CatalogFilters, Entity } from "./types.js";

const STRING_KEYS = [
  "category",
  "condition",
  "location",
  "currency",
  "company",
  "seniority",
] as const;

function text(entity: Entity, key: string): string | null {
  const value = (entity as unknown as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}

function amount(entity: Entity, key: string): number | null {
  const value = (entity as unknown as Record<string, unknown>)[key];
  return typeof value === "number" ? value : null;
}

export function matchesSubscriptionFilters(
  entity: Entity,
  canonicalUrl: string,
  filters: CatalogFilters,
): boolean {
  if (filters.q !== undefined) {
    const needle = filters.q.toLowerCase();
    const haystack = `${canonicalUrl} ${JSON.stringify(entity)}`.toLowerCase();
    if (!haystack.includes(needle)) return false;
  }

  for (const key of STRING_KEYS) {
    const wanted = filters[key];
    if (wanted === undefined) continue;
    if (text(entity, key) !== wanted) return false;
  }

  if (filters.priceMin !== undefined) {
    const value = amount(entity, "price_amount");
    if (value === null || value < filters.priceMin) return false;
  }
  if (filters.priceMax !== undefined) {
    const value = amount(entity, "price_amount");
    if (value === null || value > filters.priceMax) return false;
  }
  if (filters.salaryMin !== undefined) {
    const value = amount(entity, "salary_min");
    if (value === null || value < filters.salaryMin) return false;
  }
  if (filters.salaryMax !== undefined) {
    const value = amount(entity, "salary_max");
    if (value === null || value > filters.salaryMax) return false;
  }
  if (filters.remote !== undefined) {
    const value = (entity as unknown as Record<string, unknown>)["remote"];
    if (value !== filters.remote) return false;
  }

  return true;
}
