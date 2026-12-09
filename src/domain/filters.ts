import type { CatalogFilters, Template } from "./types.js";

export class FilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FilterError";
  }
}

const PAGING = ["limit", "cursor"] as const;

const PRODUCT_KEYS = [
  "q",
  "category",
  "condition",
  "location",
  "currency",
  "price_min",
  "price_max",
] as const;

const VACANCY_KEYS = [
  "q",
  "company",
  "location",
  "currency",
  "remote",
  "seniority",
  "salary_min",
  "salary_max",
] as const;

function text(query: Record<string, unknown>, key: string): string | undefined {
  const value = query[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    throw new FilterError(`invalid filter: ${key}`);
  }
  return value.trim();
}

function number(query: Record<string, unknown>, key: string): number | undefined {
  const value = query[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new FilterError(`invalid filter: ${key}`);
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new FilterError(`invalid filter: ${key}`);
  return parsed;
}

function boolean(query: Record<string, unknown>, key: string): boolean | undefined {
  const value = query[key];
  if (value === undefined) return undefined;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  throw new FilterError(`invalid filter: ${key}`);
}

export function parseCatalogFilters(
  template: Template,
  query: Record<string, unknown>,
): CatalogFilters {
  const allowed = new Set<string>([
    ...(template === "product_v1" ? PRODUCT_KEYS : VACANCY_KEYS),
    ...PAGING,
  ]);
  for (const key of Object.keys(query)) {
    if (!allowed.has(key)) throw new FilterError(`unknown filter: ${key}`);
  }

  const filters: CatalogFilters = {};
  const q = text(query, "q");
  if (q !== undefined) filters.q = q;

  if (template === "product_v1") {
    const category = text(query, "category");
    const condition = text(query, "condition");
    const location = text(query, "location");
    const currency = text(query, "currency");
    const priceMin = number(query, "price_min");
    const priceMax = number(query, "price_max");
    if (category !== undefined) filters.category = category;
    if (condition !== undefined) filters.condition = condition;
    if (location !== undefined) filters.location = location;
    if (currency !== undefined) filters.currency = currency;
    if (priceMin !== undefined) filters.priceMin = priceMin;
    if (priceMax !== undefined) filters.priceMax = priceMax;
  } else {
    const company = text(query, "company");
    const location = text(query, "location");
    const currency = text(query, "currency");
    const seniority = text(query, "seniority");
    const remote = boolean(query, "remote");
    const salaryMin = number(query, "salary_min");
    const salaryMax = number(query, "salary_max");
    if (company !== undefined) filters.company = company;
    if (location !== undefined) filters.location = location;
    if (currency !== undefined) filters.currency = currency;
    if (seniority !== undefined) filters.seniority = seniority;
    if (remote !== undefined) filters.remote = remote;
    if (salaryMin !== undefined) filters.salaryMin = salaryMin;
    if (salaryMax !== undefined) filters.salaryMax = salaryMax;
  }

  return filters;
}
