import { describe, expect, it } from "vitest";
import { FixedWindowRateLimiter } from "../src/rate-limit.js";
import { GenericSourceAdapter } from "../src/sources/adapter.js";
import {
  fixedLookup,
  isPublicAddress,
  safeFetch,
  SsrfError,
  type DnsResolver,
  type FetchResponse,
  type HttpTransport,
  type ResolvedAddress,
  type SafeFetchResult,
} from "../src/sources/safe-fetch.js";

function resolver(map: Record<string, ResolvedAddress[]>): DnsResolver {
  return { resolve: async (host: string) => map[host] ?? [] };
}

function transport(
  handler: (url: URL) => FetchResponse | Promise<FetchResponse>,
): HttpTransport {
  return async (url: URL) => handler(url);
}

const PUBLIC: ResolvedAddress[] = [{ address: "93.184.216.34", family: 4 }];

describe("fixedLookup", () => {
  it("returns an address array when Node requests all addresses", () => {
    let args: unknown[] = [];
    fixedLookup("93.184.216.34", 4)("example.com", { all: true }, (...received) => {
      args = received;
    });
    expect(args[0]).toBeNull();
    expect(args[1]).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });

  it("returns a single address otherwise", () => {
    let args: unknown[] = [];
    fixedLookup("93.184.216.34", 4)("example.com", { all: false }, (...received) => {
      args = received;
    });
    expect(args[0]).toBeNull();
    expect(args[1]).toBe("93.184.216.34");
    expect(args[2]).toBe(4);
  });
});

describe("isPublicAddress", () => {
  it("rejects private, loopback, link-local, CGNAT and reserved ranges", () => {
    for (const ip of [
      "0.0.0.1",
      "10.1.2.3",
      "127.0.0.1",
      "100.64.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "192.168.0.1",
      "198.18.0.1",
      "203.0.113.5",
      "224.0.0.1",
      "::1",
      "::",
      "fc00::1",
      "fd12::1",
      "fe80::1",
      "2001:db8::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    expect(isPublicAddress("93.184.216.34")).toBe(true);
    expect(isPublicAddress("2a03:6f01:1:2::a17f")).toBe(true);
  });
});

describe("safeFetch", () => {
  it("fetches an allowed host through a validated address", async () => {
    const result = await safeFetch("https://example.com/page", {
      allowedDomains: ["example.com"],
      resolver: resolver({ "example.com": PUBLIC }),
      transport: transport(() => ({ status: 200, headers: {}, body: "ok" })),
    });
    expect(result.status).toBe(200);
    expect(result.body).toBe("ok");
  });

  it("rejects a host outside the allowlist", async () => {
    await expect(
      safeFetch("https://evil.com/", {
        allowedDomains: ["example.com"],
        resolver: resolver({ "evil.com": PUBLIC }),
        transport: transport(() => ({ status: 200, headers: {}, body: "" })),
      }),
    ).rejects.toBeInstanceOf(SsrfError);
  });

  it("rejects a host that resolves to a private address", async () => {
    await expect(
      safeFetch("https://example.com/", {
        allowedDomains: ["example.com"],
        resolver: resolver({ "example.com": [{ address: "10.0.0.5", family: 4 }] }),
        transport: transport(() => ({ status: 200, headers: {}, body: "" })),
      }),
    ).rejects.toBeInstanceOf(SsrfError);
  });

  it("rate limits repeated fetches to the same host", async () => {
    let calls = 0;
    const limiter = new FixedWindowRateLimiter(() => 0);
    const options = {
      allowedDomains: ["example.com"],
      resolver: resolver({ "example.com": PUBLIC }),
      rateLimiter: limiter,
      rateLimit: { limit: 1, windowMs: 60_000 },
      transport: transport(() => {
        calls += 1;
        return { status: 200, headers: {}, body: "ok" };
      }),
    };

    await expect(safeFetch("https://example.com/a", options)).resolves.toMatchObject({ status: 200 });
    await expect(safeFetch("https://example.com/b", options)).rejects.toThrow(
      "fetch rate limit exceeded",
    );
    expect(calls).toBe(1);
  });

  it("rejects a redirect to a private address or a disallowed host", async () => {
    await expect(
      safeFetch("https://example.com/", {
        allowedDomains: ["example.com", "internal.example.com"],
        resolver: resolver({
          "example.com": PUBLIC,
          "internal.example.com": [{ address: "10.0.0.5", family: 4 }],
        }),
        transport: transport((url) =>
          url.hostname === "example.com"
            ? { status: 302, headers: { location: "https://internal.example.com/x" }, body: "" }
            : { status: 200, headers: {}, body: "" },
        ),
      }),
    ).rejects.toBeInstanceOf(SsrfError);

    await expect(
      safeFetch("https://example.com/", {
        allowedDomains: ["example.com"],
        resolver: resolver({ "example.com": PUBLIC }),
        transport: transport(() => ({
          status: 302,
          headers: { location: "https://evil.com/x" },
          body: "",
        })),
      }),
    ).rejects.toBeInstanceOf(SsrfError);
  });

  it("rejects non-https and nonstandard ports", async () => {
    await expect(
      safeFetch("http://example.com/", {
        allowedDomains: ["example.com"],
        resolver: resolver({ "example.com": PUBLIC }),
        transport: transport(() => ({ status: 200, headers: {}, body: "" })),
      }),
    ).rejects.toBeInstanceOf(SsrfError);

    await expect(
      safeFetch("https://example.com:8443/", {
        allowedDomains: ["example.com"],
        resolver: resolver({ "example.com": PUBLIC }),
        transport: transport(() => ({ status: 200, headers: {}, body: "" })),
      }),
    ).rejects.toBeInstanceOf(SsrfError);
  });

  it("can return the first redirect without following it", async () => {
    let calls = 0;
    const result = await safeFetch("https://example.com/t/short", {
      allowedDomains: ["example.com"],
      resolver: resolver({ "example.com": PUBLIC }),
      followRedirects: false,
      transport: transport((url) => {
        calls += 1;
        expect(url.pathname).toBe("/t/short");
        return {
          status: 301,
          headers: { location: "https://example.com/product/a-1/" },
          body: "",
        };
      }),
    });
    expect(calls).toBe(1);
    expect(result.status).toBe(301);
    expect(result.url).toBe("https://example.com/t/short");
    expect(result.headers["location"]).toBe("https://example.com/product/a-1/");
  });

  it("stops after the redirect limit", async () => {
    await expect(
      safeFetch("https://example.com/", {
        allowedDomains: ["example.com"],
        resolver: resolver({ "example.com": PUBLIC }),
        maxRedirects: 2,
        transport: transport(() => ({
          status: 302,
          headers: { location: "https://example.com/again" },
          body: "",
        })),
      }),
    ).rejects.toBeInstanceOf(SsrfError);
  });
});

describe("GenericSourceAdapter status mapping", () => {
  function adapter(response: SafeFetchResult | (() => Promise<SafeFetchResult>)) {
    return new GenericSourceAdapter(async () =>
      typeof response === "function" ? response() : response,
    );
  }

  it("maps 200 to available with extracted entity", async () => {
    const result = await adapter({
      status: 200,
      headers: {},
      body: '<meta property="og:title" content="Hello">',
      url: "https://example.com/",
    }).enrich({ url: "https://example.com/", allowedDomains: ["example.com"], template: "product_v1" });
    expect(result.sourceStatus).toBe("available");
    expect(result.entity).toMatchObject({ title: "Hello" });
  });

  it("maps 404/410 to unavailable and 403/500 to unknown", async () => {
    const base = { headers: {}, body: "", url: "https://example.com/" };
    expect(
      (await adapter({ ...base, status: 404 }).enrich({
        url: "https://example.com/",
        allowedDomains: ["example.com"],
        template: "vacancy_v1",
      })).sourceStatus,
    ).toBe("unavailable");
    expect(
      (await adapter({ ...base, status: 410 }).enrich({
        url: "https://example.com/",
        allowedDomains: ["example.com"],
        template: "vacancy_v1",
      })).sourceStatus,
    ).toBe("unavailable");
    expect(
      (await adapter({ ...base, status: 403 }).enrich({
        url: "https://example.com/",
        allowedDomains: ["example.com"],
        template: "vacancy_v1",
      })).sourceStatus,
    ).toBe("unknown");
    expect(
      (await adapter({ ...base, status: 500 }).enrich({
        url: "https://example.com/",
        allowedDomains: ["example.com"],
        template: "vacancy_v1",
      })).sourceStatus,
    ).toBe("unknown");
  });

  it("maps fetch errors to unknown", async () => {
    const result = await adapter(async () => {
      throw new Error("network");
    }).enrich({
      url: "https://example.com/",
      allowedDomains: ["example.com"],
      template: "vacancy_v1",
    });
    expect(result.sourceStatus).toBe("unknown");
  });
});
