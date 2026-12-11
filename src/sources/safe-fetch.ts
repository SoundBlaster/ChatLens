import { promises as dns } from "node:dns";
import type { IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { isAllowedHost } from "../domain/url.js";
import type { FixedWindowRateLimiter, RateLimitPolicy } from "../rate-limit.js";

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfError";
  }
}

export class RateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RateLimitError";
  }
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export interface DnsResolver {
  resolve(host: string): Promise<ResolvedAddress[]>;
}

export interface FetchResponse {
  status: number;
  headers: IncomingHttpHeaders | Record<string, string | string[] | undefined>;
  body: string;
}

export type HttpTransport = (
  url: URL,
  address: string,
  family: 4 | 6,
  options: { timeoutMs: number; maxBytes: number; userAgent: string },
) => Promise<FetchResponse>;

export interface SafeFetchOptions {
  allowedDomains: readonly string[];
  resolver?: DnsResolver;
  transport?: HttpTransport;
  maxRedirects?: number;
  followRedirects?: boolean;
  rateLimiter?: FixedWindowRateLimiter;
  rateLimit?: RateLimitPolicy;
  timeoutMs?: number;
  maxBytes?: number;
  userAgent?: string;
}

export interface SafeFetchResult extends FetchResponse {
  url: string;
}

const defaultResolver: DnsResolver = {
  async resolve(host: string): Promise<ResolvedAddress[]> {
    const [v4, v6] = await Promise.allSettled([dns.resolve4(host), dns.resolve6(host)]);
    const out: ResolvedAddress[] = [];
    if (v4.status === "fulfilled") {
      for (const address of v4.value) out.push({ address, family: 4 });
    }
    if (v6.status === "fulfilled") {
      for (const address of v6.value) out.push({ address, family: 6 });
    }
    return out;
  },
};

export function fixedLookup(
  address: string,
  family: 4 | 6,
): (
  hostname: string,
  options: unknown,
  callback: (...args: unknown[]) => void,
) => void {
  return (_hostname, options, callback) => {
    const all =
      typeof options === "object" &&
      options !== null &&
      (options as { all?: boolean }).all === true;
    if (all) {
      callback(null, [{ address, family }]);
    } else {
      callback(null, address, family);
    }
  };
}

function defaultTransport(
  url: URL,
  address: string,
  family: 4 | 6,
  options: { timeoutMs: number; maxBytes: number; userAgent: string },
): Promise<FetchResponse> {
  return new Promise((resolve, reject) => {
    const request = httpsRequest(
      {
        host: url.hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        servername: url.hostname,
        headers: {
          host: url.hostname,
          "user-agent": options.userAgent,
          accept: "text/html,application/xhtml+xml,application/ld+json;q=0.9,*/*;q=0.1",
        },
        lookup: fixedLookup(address, family) as never,
        timeout: options.timeoutMs,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const headers = response.headers;
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > options.maxBytes) {
            request.destroy(new SsrfError("response exceeds size limit"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          resolve({ status, headers, body: Buffer.concat(chunks).toString("utf8") });
        });
        response.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new SsrfError("request timed out")));
    request.on("error", reject);
    request.end();
  });
}

function headerValue(
  headers: IncomingHttpHeaders | Record<string, string | string[] | undefined>,
  name: string,
): string | null {
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === "string" ? value : null;
}

function ipv4Octets(ip: string): number[] | null {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }
  return parts;
}

export function isPublicAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const octets = ipv4Octets(ip);
    if (!octets) return false;
    const [a, b, c] = octets as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 0) return false;
    if (a === 192 && b === 168) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    if (a >= 224) return false;
    return true;
  }
  if (version === 6) {
    const normalized = ip.toLowerCase();
    if (normalized === "::" || normalized === "::1") return false;
    if (normalized.startsWith("::ffff:")) return isPublicAddress(normalized.slice(7));
    if (/^(fc|fd|ff)/.test(normalized)) return false;
    if (/^fe[89ab]/.test(normalized)) return false;
    if (normalized.startsWith("2001:db8")) return false;
    return true;
  }
  return false;
}

export async function safeFetch(
  input: string,
  options: SafeFetchOptions,
): Promise<SafeFetchResult> {
  const resolver = options.resolver ?? defaultResolver;
  const transport = options.transport ?? defaultTransport;
  const maxRedirects = options.maxRedirects ?? 3;
  const followRedirects = options.followRedirects !== false;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 1_048_576;
  const userAgent =
    options.userAgent ?? "ChatLensBot/0.1 (+https://chatlens.specgraph.tech)";

  let current: URL;
  try {
    current = new URL(input);
  } catch {
    throw new SsrfError("invalid URL");
  }

  for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
    if (current.protocol !== "https:") throw new SsrfError("only https URLs are allowed");
    if (current.port !== "" && current.port !== "443") {
      throw new SsrfError("nonstandard ports are not allowed");
    }
    const host = current.hostname.toLowerCase();
    if (!isAllowedHost(host, options.allowedDomains)) {
      throw new SsrfError(`host is not allowed: ${host}`);
    }
    if (options.rateLimiter && options.rateLimit) {
      const decision = options.rateLimiter.consume(`fetch:${host}`, options.rateLimit);
      if (!decision.allowed) {
        throw new RateLimitError(`fetch rate limit exceeded for ${host}`);
      }
    }
    const addresses = await resolver.resolve(host);
    if (addresses.length === 0) throw new SsrfError(`host did not resolve: ${host}`);
    if (addresses.some((entry) => !isPublicAddress(entry.address))) {
      throw new SsrfError(`host resolves to a non-public address: ${host}`);
    }
    const address = addresses[0]!;
    const response = await transport(current, address.address, address.family, {
      timeoutMs,
      maxBytes,
      userAgent,
    });
    if (!followRedirects && [301, 302, 303, 307, 308].includes(response.status)) {
      return { ...response, url: current.toString() };
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = headerValue(response.headers, "location");
      if (!location) return { ...response, url: current.toString() };
      current = new URL(location, current);
      continue;
    }
    return { ...response, url: current.toString() };
  }
  throw new SsrfError("too many redirects");
}
