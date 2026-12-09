import { normalizeEntity } from "../domain/templates.js";
import type { Entity, Template } from "../domain/types.js";

export function emptyEntity(template: Template): Entity {
  return normalizeEntity(template, {});
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return "";
      }
    })
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      try {
        return String.fromCodePoint(Number(dec));
      } catch {
        return "";
      }
    });
}

function clean(value: string | null | undefined): string | null {
  if (!value) return null;
  const decoded = decodeEntities(value).trim();
  return decoded ? decoded : null;
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tag))) {
    attrs[match[1]!.toLowerCase()] = match[3] ?? match[4] ?? match[5] ?? "";
  }
  return attrs;
}

function collectMeta(html: string): Map<string, string> {
  const meta = new Map<string, string>();
  const re = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const attrs = parseAttributes(match[0]);
    const key = (attrs["property"] ?? attrs["name"])?.toLowerCase();
    const content = attrs["content"];
    if (key && content !== undefined && !meta.has(key)) meta.set(key, decodeEntities(content));
  }
  return meta;
}

function pageTitle(html: string): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return clean(match?.[1]);
}

function jsonLdNodes(html: string): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const raw = match[1];
    if (!raw) continue;
    try {
      const parsed: unknown = JSON.parse(raw.trim());
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const object = item as Record<string, unknown>;
        const graph = object["@graph"];
        if (Array.isArray(graph)) {
          for (const entry of graph) {
            if (entry && typeof entry === "object") nodes.push(entry as Record<string, unknown>);
          }
        } else {
          nodes.push(object);
        }
      }
    } catch {
      // invalid JSON-LD is ignored
    }
  }
  return nodes;
}

function typesOf(node: Record<string, unknown>): string[] {
  const type = node["@type"];
  if (typeof type === "string") return [type];
  if (Array.isArray(type)) return type.filter((item): item is string => typeof item === "string");
  return [];
}

function findNode(
  nodes: Record<string, unknown>[],
  wanted: string,
): Record<string, unknown> | undefined {
  return nodes.find((node) => typesOf(node).includes(wanted));
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function addressToText(value: unknown): string | null {
  if (typeof value === "string") return asString(value);
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    const parts = [
      object["streetAddress"],
      object["addressLocality"],
      object["addressRegion"],
      object["addressCountry"],
    ]
      .map(asString)
      .filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(", ") : null;
  }
  return null;
}

function productEntity(
  html: string,
  meta: Map<string, string>,
  nodes: Record<string, unknown>[],
): Entity {
  const product = findNode(nodes, "Product");
  const offersRaw = product?.["offers"];
  const offer = (Array.isArray(offersRaw) ? offersRaw[0] : offersRaw) as
    | Record<string, unknown>
    | undefined;
  const price =
    asNumber(offer?.["price"]) ??
    asNumber(meta.get("product:price:amount")) ??
    asNumber(meta.get("og:price:amount"));
  const currency =
    asString(offer?.["priceCurrency"]) ??
    asString(meta.get("product:price:currency")) ??
    asString(meta.get("og:price:currency"));
  const imageRaw = product?.["image"];
  const image = typeof imageRaw === "string" ? imageRaw : Array.isArray(imageRaw) ? asString(imageRaw[0]) : null;
  return normalizeEntity("product_v1", {
    title: asString(product?.["name"]) ?? asString(meta.get("og:title")) ?? pageTitle(html),
    price_amount: price,
    currency,
    image_url: asString(image) ?? asString(meta.get("og:image")),
    category: asString(product?.["category"]),
    condition: asString(meta.get("product:condition")),
    location: asString(product?.["contentLocation"]),
  });
}

function vacancyEntity(
  html: string,
  meta: Map<string, string>,
  nodes: Record<string, unknown>[],
): Entity {
  const job = findNode(nodes, "JobPosting");
  const organization = job?.["hiringOrganization"];
  const company =
    organization && typeof organization === "object"
      ? asString((organization as Record<string, unknown>)["name"])
      : asString(organization);

  let salaryMin: number | null = null;
  let salaryMax: number | null = null;
  let currency: string | null = null;
  const base = job?.["baseSalary"];
  if (base && typeof base === "object") {
    const baseObject = base as Record<string, unknown>;
    currency = asString(baseObject["currency"]);
    const value = baseObject["value"];
    if (value && typeof value === "object") {
      const valueObject = value as Record<string, unknown>;
      salaryMin = asNumber(valueObject["minValue"]);
      salaryMax = asNumber(valueObject["maxValue"]);
      if (salaryMin === null && salaryMax === null) {
        const single = asNumber(valueObject["value"]);
        salaryMin = single;
        salaryMax = single;
      }
    } else {
      const single = asNumber(value);
      salaryMin = single;
      salaryMax = single;
    }
  }

  const locationRaw = job?.["jobLocation"];
  const locationItem = Array.isArray(locationRaw) ? locationRaw[0] : locationRaw;
  const location =
    locationItem && typeof locationItem === "object"
      ? addressToText((locationItem as Record<string, unknown>)["address"])
      : addressToText(locationItem);

  const remoteRaw = asString(job?.["jobLocationType"]);
  const remote = remoteRaw && /telecommute|remote/i.test(remoteRaw) ? true : null;

  const skillsRaw = job?.["skills"] ?? job?.["qualifications"];
  let skills: string[] | null = null;
  if (Array.isArray(skillsRaw)) {
    skills = skillsRaw.filter((item): item is string => typeof item === "string");
  } else if (typeof skillsRaw === "string") {
    skills = [skillsRaw];
  }

  return normalizeEntity("vacancy_v1", {
    title:
      asString(job?.["title"]) ??
      asString(job?.["name"]) ??
      asString(meta.get("og:title")) ??
      pageTitle(html),
    company: company ?? asString(meta.get("og:site_name")),
    salary_min: salaryMin,
    salary_max: salaryMax,
    currency,
    remote,
    seniority:
      asString(job?.["experienceRequirements"]) ?? asString(job?.["occupationalCategory"]),
    skills,
    location,
  });
}

export function extractEntity(template: Template, html: string): Entity {
  const meta = collectMeta(html);
  const nodes = jsonLdNodes(html);
  return template === "product_v1"
    ? productEntity(html, meta, nodes)
    : vacancyEntity(html, meta, nodes);
}
