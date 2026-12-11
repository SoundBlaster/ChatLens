import { normalizeEntity } from "../domain/templates.js";
import type { Entity } from "../domain/types.js";
import {
  GenericSourceAdapter,
  type EnrichRequest,
  type EnrichResult,
  type SafeFetcher,
  type SourceAdapter,
} from "./adapter.js";
import { emptyEntity } from "./metadata.js";
import { safeFetch, type SafeFetchResult } from "./safe-fetch.js";
import { FixedWindowRateLimiter, type RateLimitPolicy } from "../rate-limit.js";

function existingTitle(
  entity: Entity | undefined,
  url: string,
  genericLabels: readonly string[],
): string | null {
  if (!entity) return null;
  const value = (entity as { title?: unknown }).title;
  if (typeof value !== "string") return null;
  const title = value.trim();
  if (title === "" || title === url || /https?:\/\//i.test(title)) return null;
  const label = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  if (genericLabels.includes(label)) return null;
  return title;
}

function headerValue(
  headers: Record<string, string | string[] | undefined> | object,
  name: string,
): string | null {
  const record = headers as Record<string, string | string[] | undefined>;
  const value = record[name] ?? record[name.toLowerCase()];
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === "string" ? value : null;
}

export function isOzonHost(host: string): boolean {
  const value = host.toLowerCase();
  return value === "ozon.ru" || value.endsWith(".ozon.ru");
}

export function isWildberriesHost(host: string): boolean {
  const value = host.toLowerCase();
  return value === "wildberries.ru" || value.endsWith(".wildberries.ru");
}

function titleFromOzonSlug(pathname: string): string | null {
  const match = /^\/product\/([^/]+)\/?$/i.exec(pathname);
  if (!match?.[1]) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(match[1]);
  } catch {
    slug = match[1];
  }
  const withoutProductId = slug.replace(/-\d+$/, "");
  const words = withoutProductId
    .split(/[-_]+/)
    .map((word) => word.trim())
    .filter((word) => word !== "");
  if (words.length === 0) return null;
  const title = words.join(" ");
  return title.charAt(0).toUpperCase() + title.slice(1);
}

export function ozonTitleFromUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return isOzonHost(url.hostname) ? titleFromOzonSlug(url.pathname) : null;
  } catch {
    return null;
  }
}

export function wildberriesProductId(value: string): string | null {
  try {
    const url = new URL(value);
    if (!isWildberriesHost(url.hostname)) return null;
    return /^\/catalog\/(\d+)\//i.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

export async function enrichOzon(
  request: EnrichRequest,
  fetcher: SafeFetcher,
): Promise<EnrichResult> {
  const keepTitle = existingTitle(request.existingEntity, request.url, ["ozon", "озон"]);
  let productUrl = request.url;
  try {
    const parsed = new URL(request.url);
    if (!isOzonHost(parsed.hostname)) {
      return { sourceStatus: "unknown", entity: emptyEntity(request.template) };
    }
    if (/^\/t\/[^/]+\/?$/.test(parsed.pathname)) {
      const response = await fetcher(request.url, {
        allowedDomains: request.allowedDomains,
        followRedirects: false,
      });
      if (response.status === 404 || response.status === 410) {
        return { sourceStatus: "unavailable", entity: emptyEntity(request.template) };
      }
      const location = headerValue(response.headers, "location");
      if (!location) {
        return {
          sourceStatus: "unknown",
          entity: normalizeEntity(request.template, { title: keepTitle }),
        };
      }
      productUrl = new URL(location, request.url).toString();
    }
    const title = keepTitle ?? ozonTitleFromUrl(productUrl);
    return {
      sourceStatus: "unknown",
      entity: normalizeEntity(request.template, { title }),
    };
  } catch {
    return {
      sourceStatus: "unknown",
      entity: normalizeEntity(request.template, { title: keepTitle }),
    };
  }
}

export async function enrichWildberries(request: EnrichRequest): Promise<EnrichResult> {
  const keepTitle = existingTitle(request.existingEntity, request.url, [
    "wb",
    "wildberries",
    "вайлдберриз",
  ]);
  const id = wildberriesProductId(request.url);
  const title = keepTitle ?? (id ? `Wildberries #${id}` : null);
  return {
    sourceStatus: "unknown",
    entity: normalizeEntity(request.template, { title }),
  };
}

export class DomainSourceAdapter implements SourceAdapter {
  private readonly generic: GenericSourceAdapter;

  constructor(private readonly fetcher: SafeFetcher = safeFetch) {
    this.generic = new GenericSourceAdapter(fetcher);
  }

  async enrich(request: EnrichRequest): Promise<EnrichResult> {
    let host: string;
    try {
      host = new URL(request.url).hostname.toLowerCase();
    } catch {
      return { sourceStatus: "unknown", entity: emptyEntity(request.template) };
    }
    if (isOzonHost(host)) return enrichOzon(request, this.fetcher);
    if (isWildberriesHost(host)) return enrichWildberries(request);
    return this.generic.enrich(request);
  }
}

export interface DomainAdapterOptions {
  fetcher?: SafeFetcher;
  fetchRateLimit?: RateLimitPolicy;
}

export function createSourceAdapter(options: DomainAdapterOptions = {}): SourceAdapter {
  if (options.fetcher) return new DomainSourceAdapter(options.fetcher);
  const limiter = new FixedWindowRateLimiter();
  const rateLimit = options.fetchRateLimit ?? { limit: 60, windowMs: 60_000 };
  const fetcher: SafeFetcher = (url, fetchOptions): Promise<SafeFetchResult> =>
    safeFetch(url, { ...fetchOptions, rateLimiter: limiter, rateLimit });
  return new DomainSourceAdapter(fetcher);
}
