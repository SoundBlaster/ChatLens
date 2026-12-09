const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "yclid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "_hsenc",
  "_hsmi",
  "ref_src",
  "ref_url",
]);

export class UrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UrlError";
  }
}

export interface NormalizedUrl {
  canonical: string;
  host: string;
}

export function normalizeUrl(raw: string): NormalizedUrl {
  const trimmed = raw.trim();
  if (!trimmed) throw new UrlError("empty URL");

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new UrlError("not a valid URL");
  }

  if (url.protocol !== "https:") throw new UrlError("only https URLs are allowed");
  if (url.username || url.password) throw new UrlError("URL credentials are not allowed");
  if (url.port !== "") throw new UrlError("nonstandard ports are not allowed");

  const host = url.hostname.toLowerCase();
  if (!host.includes(".")) throw new UrlError("invalid host");

  const kept: [string, string][] = [];
  for (const [key, value] of new URLSearchParams(url.search)) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) continue;
    kept.push([key, value]);
  }
  kept.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));

  const params = new URLSearchParams();
  for (const [key, value] of kept) params.append(key, value);
  const search = params.toString() ? `?${params.toString()}` : "";
  const path = url.pathname || "/";
  const canonical = `https://${host}${path}${search}`;

  return { canonical, host };
}

export function isAllowedHost(host: string, allowedDomains: readonly string[]): boolean {
  const candidate = host.toLowerCase();
  return allowedDomains.some((domain) => {
    const allowed = domain.toLowerCase();
    return candidate === allowed || candidate.endsWith(`.${allowed}`);
  });
}
