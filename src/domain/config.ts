import { z } from "zod";
import type { BoardConfig } from "./types.js";

const hostname = z
  .string()
  .min(1)
  .max(253)
  .regex(
    /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i,
    "invalid domain",
  );

const configSchema = z
  .object({
    schema_version: z.literal(1),
    name: z.string().min(1).max(200),
    source: z
      .object({
        chat_id: z.string().min(1),
        topic_id: z.string().min(1).nullable().optional(),
      })
      .strict(),
    access: z.enum(["members", "public"]),
    entity_schema: z.enum(["product_v1", "vacancy_v1"]),
    allowed_domains: z
      .array(hostname)
      .min(1)
      .transform((domains) => domains.map((domain) => domain.toLowerCase())),
    publication: z
      .object({
        ttl_seconds: z.number().int().positive(),
        max_active_per_author: z.number().int().min(1),
        moderation: z.enum(["automatic", "manual"]),
        anonymous: z.boolean(),
      })
      .strict(),
  })
  .strict();

export class ConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid board config: ${issues.join("; ")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

export function validateConfig(input: unknown): BoardConfig {
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
    );
    throw new ConfigError(issues);
  }
  return parsed.data;
}
