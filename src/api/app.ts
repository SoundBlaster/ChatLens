import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { SessionService } from "../auth/session.js";
import { InitDataError, verifyInitData } from "../domain/auth.js";
import { authorKey } from "../domain/author.js";
import { ConfigError, validateConfig } from "../domain/config.js";
import { FilterError, parseCatalogFilters } from "../domain/filters.js";
import { normalizeEntity } from "../domain/templates.js";
import type {
  Board,
  CatalogFilters,
  ImportRecord,
  SourceStatus,
  TelegramUpdate,
  Visibility,
} from "../domain/types.js";
import { handleWebhook } from "../ingestion/webhook.js";
import { importRecords } from "../services/import.js";
import { enqueueNotificationsForPublication } from "../services/notify.js";
import type {
  CatalogCursor,
  ImportedPublication,
  Listing,
  Repository,
} from "../storage/repository.js";
import type { ChatMemberStatus } from "../telegram/api.js";
import type { BillingService } from "../services/billing.js";
import { isAdminStatus, isMemberStatus } from "../telegram/membership.js";
import {
  FixedWindowRateLimiter,
  type RateLimitDecision,
  type RateLimitPolicy,
} from "../rate-limit.js";

export interface MembershipChecker {
  getStatus(chatId: string, userId: string | number): Promise<ChatMemberStatus | null>;
  getStatusUncached(chatId: string, userId: string | number): Promise<ChatMemberStatus | null>;
}

export interface AppOptions {
  repo: Repository;
  webhookSecret: string;
  botToken?: string;
  sessionSecret?: string;
  fakeAuth?: boolean;
  membership?: MembershipChecker;
  billing?: BillingService;
  rateLimiter?: FixedWindowRateLimiter;
  rateLimit?: {
    auth?: RateLimitPolicy;
    import?: RateLimitPolicy;
  };
  now?: () => Date;
  logger?: boolean;
}

function fail(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
): FastifyReply {
  return reply.code(status).send({ error: { code, message } });
}

function header(request: FastifyRequest, name: string): string | null {
  const value = request.headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === "string" ? value : null;
}

function encodeCursor(cursor: CatalogCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeCursor(raw: string): CatalogCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as CatalogCursor).sourceDate === "string" &&
      typeof (parsed as CatalogCursor).id === "string"
    ) {
      return parsed as CatalogCursor;
    }
  } catch {
    return null;
  }
  return null;
}

function publicListing(listing: Listing): Record<string, unknown> {
  return {
    id: listing.id,
    canonicalUrl: listing.canonicalUrl,
    sourceDate: listing.sourceDate,
    expiresAt: listing.expiresAt,
    visibility: listing.visibility,
    sourceStatus: listing.sourceStatus,
    entity: listing.entity,
  };
}

const VISIBILITY_VALUES = new Set([
  "pending",
  "active",
  "hidden",
  "rejected",
  "expired",
  "evicted",
]);
const SOURCE_STATUS_VALUES = new Set(["unknown", "available", "unavailable"]);

function parseBundlePublications(
  raw: unknown,
  board: Board,
): { records: ImportedPublication[]; skipped: number } {
  if (!Array.isArray(raw)) return { records: [], skipped: 0 };
  const records: ImportedPublication[] = [];
  let skipped = 0;
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      skipped += 1;
      continue;
    }
    const value = item as Record<string, unknown>;
    if (
      typeof value["canonical_url"] !== "string" ||
      typeof value["source_date"] !== "string" ||
      !VISIBILITY_VALUES.has(String(value["visibility"])) ||
      !SOURCE_STATUS_VALUES.has(String(value["source_status"]))
    ) {
      skipped += 1;
      continue;
    }
    records.push({
      canonicalUrl: value["canonical_url"],
      sourceDate: value["source_date"],
      visibility: value["visibility"] as Visibility,
      sourceStatus: value["source_status"] as SourceStatus,
      entity: normalizeEntity(board.config.entity_schema, value["entity"]),
      authorKey: typeof value["author_key"] === "string" ? value["author_key"] : null,
    });
  }
  return { records, skipped };
}

function parseSubscriptionFilter(board: Board, raw: unknown): CatalogFilters {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new FilterError("filter must be an object");
  }
  const query: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key === "limit" || key === "cursor") {
      throw new FilterError(`unknown filter: ${key}`);
    }
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
      throw new FilterError(`invalid filter: ${key}`);
    }
    query[key] = String(value);
  }
  return parseCatalogFilters(board.config.entity_schema, query);
}

function subscriptionFilterJson(filter: CatalogFilters): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (filter.q !== undefined) out.q = filter.q;
  if (filter.category !== undefined) out.category = filter.category;
  if (filter.condition !== undefined) out.condition = filter.condition;
  if (filter.location !== undefined) out.location = filter.location;
  if (filter.currency !== undefined) out.currency = filter.currency;
  if (filter.company !== undefined) out.company = filter.company;
  if (filter.seniority !== undefined) out.seniority = filter.seniority;
  if (filter.remote !== undefined) out.remote = filter.remote;
  if (filter.priceMin !== undefined) out.price_min = filter.priceMin;
  if (filter.priceMax !== undefined) out.price_max = filter.priceMax;
  if (filter.salaryMin !== undefined) out.salary_min = filter.salaryMin;
  if (filter.salaryMax !== undefined) out.salary_max = filter.salaryMax;
  return out;
}

export function buildApp(options: AppOptions): FastifyInstance {
  const now = options.now ?? ((): Date => new Date());
  const app = Fastify({ logger: options.logger ?? false });
  const fakeAuth = options.fakeAuth !== false;
  const session = options.sessionSecret ? new SessionService(options.sessionSecret) : undefined;
  const rateLimiter =
    options.rateLimiter ?? new FixedWindowRateLimiter(() => now().getTime());
  const authRateLimit = options.rateLimit?.auth ?? { limit: 20, windowMs: 60_000 };
  const importRateLimit = options.rateLimit?.import ?? { limit: 5, windowMs: 60_000 };

  const resolveUser = (request: FastifyRequest): string | null => {
    const authorization = header(request, "authorization");
    if (authorization && authorization.toLowerCase().startsWith("bearer ")) {
      if (!session) return null;
      const userId = session.verify(authorization.slice(7).trim());
      return userId === null ? null : String(userId);
    }
    if (fakeAuth) return header(request, "x-telegram-user-id");
    return null;
  };

  const billingActive = (board: Board): boolean =>
    !options.billing || !options.billing.enforced || options.billing.isActive(board, now());

  const ensureMember = async (request: FastifyRequest, board: Board): Promise<string | null> => {
    const userId = resolveUser(request);
    if (userId === null) return null;
    if (options.billing && !billingActive(board)) {
      if (fakeAuth) {
        if (header(request, "x-fake-admin") !== "1") return null;
      } else {
        if (!options.membership) return null;
        const status = await options.membership.getStatus(board.chatId, userId);
        if (!isAdminStatus(status)) return null;
      }
    }
    if (board.config.access === "public") return userId;
    if (fakeAuth) return userId;
    if (!options.membership) return null;
    const status = await options.membership.getStatus(board.chatId, userId);
    return isMemberStatus(status) ? userId : null;
  };

  const ensureAdmin = async (request: FastifyRequest, chatId: string): Promise<boolean> => {
    if (fakeAuth && header(request, "x-fake-admin") === "1") return true;
    const userId = resolveUser(request);
    if (userId === null) return false;
    if (!options.membership) return false;
    const status = await options.membership.getStatusUncached(chatId, userId);
    return isAdminStatus(status);
  };

  const rejectRateLimited = (
    reply: FastifyReply,
    decision: RateLimitDecision,
    message: string,
  ): FastifyReply => {
    reply.header("retry-after", String(decision.retryAfterSeconds));
    return fail(reply, 429, "rate_limited", message);
  };

  const ensurePaidAdmin = async (request: FastifyRequest, board: Board): Promise<boolean> => {
    if (!billingActive(board)) return false;
    return ensureAdmin(request, board.chatId);
  };

  const ensureWritableMember = async (
    request: FastifyRequest,
    board: Board,
  ): Promise<string | null> => {
    if (!billingActive(board)) return null;
    return ensureMember(request, board);
  };

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ConfigError) {
      return fail(reply, 422, "invalid_config", error.message);
    }
    request.log.error(error);
    return fail(reply, 500, "internal", "Internal error");
  });

  app.get("/health/live", async () => ({ status: "ok" }));

  app.get("/health/ready", async () => ({
    status: "ok",
    database: "ok",
    engine: options.repo.kind,
  }));

  app.post("/v1/auth/telegram", async (request, reply) => {
    if (!options.botToken) {
      return fail(reply, 503, "unavailable", "Telegram bot token is not configured");
    }
    const body = request.body as { initData?: unknown } | undefined;
    if (typeof body?.initData !== "string") {
      return fail(reply, 422, "invalid_input", "initData is required");
    }
    try {
      const result = verifyInitData(body.initData, options.botToken, now());
      const userId = result.user?.id ?? null;
      const decision = rateLimiter.consume(`auth:${userId ?? request.ip}`, authRateLimit);
      if (!decision.allowed) {
        return rejectRateLimited(reply, decision, "Too many authentication attempts");
      }
      if (session && userId !== null) {
        const issued = session.issue(userId);
        return {
          userId,
          authDate: result.authDate.toISOString(),
          token: issued.token,
          expiresAt: issued.expiresAt,
        };
      }
      return { userId, authDate: result.authDate.toISOString() };
    } catch (error) {
      if (error instanceof InitDataError) {
        return fail(reply, 401, "unauthorized", error.message);
      }
      throw error;
    }
  });

  app.post("/v1/boards", async (request, reply) => {
    const body = request.body as { config?: unknown } | undefined;
    const config = validateConfig(body?.config);
    if (!(await ensureAdmin(request, String(config.source.chat_id)))) {
      return fail(reply, 403, "forbidden", "Administrator verification is required");
    }
    const board = await options.repo.createBoard({
      config,
      secret: randomBytes(24).toString("hex"),
      now: now().toISOString(),
    });
    return reply.code(201).send({ boardId: board.id, version: board.configVersion });
  });

  app.get("/v1/boards", async (request, reply) => {
    if (resolveUser(request) === null) {
      return fail(reply, 401, "unauthorized", "Telegram user id is required");
    }
    const query = request.query as Record<string, unknown>;
    const chatId = typeof query["chat_id"] === "string" ? query["chat_id"].trim() : "";
    if (!chatId) return fail(reply, 422, "invalid_input", "chat_id is required");
    const topicRaw = query["topic_id"];
    const topicId =
      typeof topicRaw === "string" && topicRaw.trim() !== "" ? topicRaw.trim() : null;
    const boards = await options.repo.findBoardsByChat(chatId, topicId);
    const items = [];
    for (const board of boards) {
      if ((await ensureMember(request, board)) === null) continue;
      items.push({
        id: board.id,
        name: board.config.name,
        entity_schema: board.config.entity_schema,
      });
    }
    return { items };
  });

  app.get("/v1/boards/:id", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    if ((await ensureMember(request, board)) === null) {
      return fail(reply, 404, "not_found", "Board not found");
    }
    return {
      id: board.id,
      name: board.config.name,
      access: board.config.access,
      entity_schema: board.config.entity_schema,
      allowed_domains: board.config.allowed_domains,
      publication: board.config.publication,
      version: board.configVersion,
    };
  });

  if (options.billing) {
    const billing = options.billing;
    app.get("/v1/boards/:id/billing", async (request, reply) => {
      const board = await options.repo.getBoard((request.params as { id: string }).id);
      if (!board) return fail(reply, 404, "not_found", "Board not found");
      if (!(await ensureAdmin(request, board.chatId))) {
        return fail(reply, 403, "forbidden", "Administrator verification is required");
      }
      const status = billing.status(board, now());
      return {
        active: status.active,
        enforced: status.enforced,
        expires_at: status.expiresAt,
        price_stars: status.priceStars,
        currency: status.currency,
        period_days: status.periodDays,
      };
    });

    app.post("/v1/boards/:id/billing/invoice", async (request, reply) => {
      const board = await options.repo.getBoard((request.params as { id: string }).id);
      if (!board) return fail(reply, 404, "not_found", "Board not found");
      if (!(await ensureAdmin(request, board.chatId))) {
        return fail(reply, 403, "forbidden", "Administrator verification is required");
      }
      const payerId = resolveUser(request);
      if (payerId === null) {
        return fail(reply, 401, "unauthorized", "Telegram user id is required");
      }
      const invoice = await billing.createInvoice(board, payerId);
      return reply.code(201).send({
        invoice_link: invoice.invoiceLink,
        amount: invoice.amount,
        currency: invoice.currency,
        expires_at: invoice.payloadExpiresAt,
      });
    });
  }

  app.patch("/v1/boards/:id", async (request, reply) => {
    const boardId = (request.params as { id: string }).id;
    const existing = await options.repo.getBoard(boardId);
    if (!existing) return fail(reply, 404, "not_found", "Board not found");
    if (!(await ensurePaidAdmin(request, existing))) {
      return fail(reply, 403, "forbidden", "An active Administrator entitlement is required");
    }
    const body = request.body as { expectedVersion?: unknown; config?: unknown } | undefined;
    if (typeof body?.expectedVersion !== "number" || !Number.isInteger(body.expectedVersion)) {
      return fail(reply, 422, "invalid_input", "expectedVersion is required");
    }
    const config = validateConfig(body?.config);
    const result = await options.repo.updateBoardConfig(
      boardId,
      body.expectedVersion,
      config,
      now().toISOString(),
    );
    if (result === null) return fail(reply, 404, "not_found", "Board not found");
    if (result === "conflict") {
      return fail(reply, 409, "conflict", "Configuration version conflict");
    }
    return reply.code(200).send({ version: result.version });
  });

  app.put("/v1/boards/:id/allowed-domains", async (request, reply) => {
    const boardId = (request.params as { id: string }).id;
    const existing = await options.repo.getBoard(boardId);
    if (!existing) return fail(reply, 404, "not_found", "Board not found");
    if (!(await ensurePaidAdmin(request, existing))) {
      return fail(reply, 403, "forbidden", "An active Administrator entitlement is required");
    }
    const body = request.body as
      | { expectedVersion?: unknown; allowed_domains?: unknown }
      | undefined;
    if (typeof body?.expectedVersion !== "number" || !Number.isInteger(body.expectedVersion)) {
      return fail(reply, 422, "invalid_input", "expectedVersion is required");
    }
    const config = validateConfig({
      ...existing.config,
      allowed_domains: body?.allowed_domains,
    });
    const result = await options.repo.updateBoardConfig(
      boardId,
      body.expectedVersion,
      config,
      now().toISOString(),
    );
    if (result === null) return fail(reply, 404, "not_found", "Board not found");
    if (result === "conflict") {
      return fail(reply, 409, "conflict", "Configuration version conflict");
    }
    return reply.code(200).send({ version: result.version, allowed_domains: config.allowed_domains });
  });

  app.post("/v1/telegram/webhook/:instance", async (request, reply) => {
    const secret = header(request, "x-telegram-bot-api-secret-token");
    if (secret !== options.webhookSecret) {
      return fail(reply, 401, "unauthorized", "Invalid webhook secret");
    }
    const update = request.body as TelegramUpdate | undefined;
    if (!update || typeof update.update_id !== "number") {
      return fail(reply, 422, "invalid_update", "update_id is required");
    }
    const instance = (request.params as { instance: string }).instance;
    const outcome = await handleWebhook(options.repo, instance, update, now(), options.billing);
    return reply.code(200).send({ ok: true, duplicate: outcome.duplicate, result: outcome.result });
  });

  app.post("/v1/boards/:id/import", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    if (!(await ensurePaidAdmin(request, board))) {
      return fail(reply, 403, "forbidden", "An active Administrator entitlement is required");
    }
    const decision = rateLimiter.consume(
      `import:${board.id}:${resolveUser(request) ?? request.ip}`,
      importRateLimit,
    );
    if (!decision.allowed) {
      return rejectRateLimited(reply, decision, "Too many import requests");
    }
    const body = request.body as { records?: unknown } | undefined;
    if (!Array.isArray(body?.records) || body.records.length > 500) {
      return fail(reply, 422, "invalid_input", "records must be an array of at most 500 items");
    }
    const counters = await importRecords(options.repo, board, body.records as ImportRecord[], now());
    return reply.code(200).send(counters);
  });

  app.get("/v1/boards/:id/export", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    if (!(await ensureAdmin(request, board.chatId))) {
      return fail(reply, 403, "forbidden", "Administrator verification is required");
    }
    const publications = await options.repo.listAllPublications(board.id);
    return {
      bundle_schema_version: 1,
      exported_at: now().toISOString(),
      board: {
        id: board.id,
        config_version: board.configVersion,
        config: board.config,
      },
      publications: publications.map((publication) => ({
        id: publication.id,
        canonical_url: publication.canonicalUrl,
        source_date: publication.sourceDate,
        expires_at: publication.expiresAt,
        visibility: publication.visibility,
        source_status: publication.sourceStatus,
        entity: publication.entity,
        author_key: publication.authorKey,
      })),
    };
  });

  app.post("/v1/boards/:id/import-bundle", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    if (!(await ensurePaidAdmin(request, board))) {
      return fail(reply, 403, "forbidden", "An active Administrator entitlement is required");
    }
    const decision = rateLimiter.consume(
      `import:${board.id}:${resolveUser(request) ?? request.ip}`,
      importRateLimit,
    );
    if (!decision.allowed) {
      return rejectRateLimited(reply, decision, "Too many import requests");
    }
    const bundle = request.body as Record<string, unknown> | undefined;
    if (!bundle || bundle["bundle_schema_version"] !== 1) {
      return fail(reply, 422, "invalid_bundle", "bundle_schema_version 1 is required");
    }
    const parsed = parseBundlePublications(bundle["publications"], board);
    const result = await options.repo.importPublications(board, parsed.records, now());
    return reply.code(200).send({
      imported: result.imported,
      skipped: result.skipped + parsed.skipped,
    });
  });

  app.get("/v1/boards/:id/listings", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    if ((await ensureMember(request, board)) === null) {
      return fail(reply, 401, "unauthorized", "Membership is required");
    }
    const query = request.query as Record<string, unknown>;
    let cursor: CatalogCursor | null = null;
    if (typeof query["cursor"] === "string" && query["cursor"]) {
      cursor = decodeCursor(query["cursor"]);
      if (!cursor) return fail(reply, 422, "invalid_cursor", "Invalid cursor");
    }
    const limit = typeof query["limit"] === "string" ? Number(query["limit"]) : 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return fail(reply, 422, "invalid_limit", "limit must be between 1 and 100");
    }
    let filters;
    try {
      filters = parseCatalogFilters(board.config.entity_schema, query);
    } catch (error) {
      if (error instanceof FilterError) {
        return fail(reply, 422, "invalid_filter", error.message);
      }
      throw error;
    }
    const result = await options.repo.listCatalog({
      boardId: board.id,
      now: now(),
      limit,
      cursor,
      filters,
    });
    return {
      items: result.items.map(publicListing),
      nextCursor: result.nextCursor ? encodeCursor(result.nextCursor) : null,
    };
  });

  app.get("/v1/boards/:id/moderation", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    if (!(await ensurePaidAdmin(request, board))) {
      return fail(reply, 403, "forbidden", "An active Administrator entitlement is required");
    }
    const items = await options.repo.listModerationQueue(board.id, now());
    return { items: items.map(publicListing) };
  });

  app.get("/v1/boards/:id/mine", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    const userId = await ensureMember(request, board);
    if (!userId) return fail(reply, 401, "unauthorized", "Telegram user id is required");
    const items = await options.repo.listMine(board.id, authorKey(board.secret, userId), now());
    return { items: items.map(publicListing) };
  });

  app.get("/v1/boards/:id/subscriptions", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    const userId = await ensureMember(request, board);
    if (!userId) return fail(reply, 401, "unauthorized", "Telegram user id is required");
    const items = await options.repo.listSubscriptions(board.id, userId);
    return {
      items: items.map((subscription) => ({
        id: subscription.id,
        filter: subscriptionFilterJson(subscription.filter),
        enabled: subscription.enabled,
      })),
    };
  });

  app.post("/v1/boards/:id/subscriptions", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    const userId = await ensureWritableMember(request, board);
    if (!userId) return fail(reply, 401, "unauthorized", "Telegram user id is required");
    const body = request.body as { filter?: unknown; enabled?: unknown } | undefined;
    if (body?.enabled !== undefined && typeof body.enabled !== "boolean") {
      return fail(reply, 422, "invalid_input", "enabled must be a boolean");
    }
    let filter;
    try {
      filter = parseSubscriptionFilter(board, body?.filter);
    } catch (error) {
      if (error instanceof FilterError) {
        return fail(reply, 422, "invalid_filter", error.message);
      }
      throw error;
    }
    const subscription = await options.repo.upsertSubscription({
      boardId: board.id,
      telegramUserId: userId,
      filter,
      enabled: body?.enabled === true,
      now: now(),
    });
    return reply.code(200).send({
      id: subscription.id,
      filter: subscriptionFilterJson(subscription.filter),
      enabled: subscription.enabled,
    });
  });

  app.delete("/v1/boards/:id/subscriptions/:subscriptionId", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    const userId = await ensureWritableMember(request, board);
    if (!userId) return fail(reply, 401, "unauthorized", "Telegram user id is required");
    const { subscriptionId } = request.params as { subscriptionId: string };
    const deleted = await options.repo.deleteSubscription(board.id, userId, subscriptionId);
    if (!deleted) return fail(reply, 404, "not_found", "Subscription not found");
    return reply.code(204).send();
  });

  app.get("/v1/boards/:id/favorites", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    const userId = await ensureMember(request, board);
    if (!userId) return fail(reply, 401, "unauthorized", "Telegram user id is required");
    const items = await options.repo.listFavorites(board.id, userId, now());
    return { items: items.map(publicListing) };
  });

  app.put("/v1/boards/:id/favorites/:listingId", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    const userId = await ensureWritableMember(request, board);
    if (!userId) return fail(reply, 401, "unauthorized", "Telegram user id is required");
    const { listingId } = request.params as { listingId: string };
    const ok = await options.repo.addFavorite(board.id, userId, listingId);
    if (!ok) return fail(reply, 404, "not_found", "Listing not found");
    return reply.code(204).send();
  });

  app.delete("/v1/boards/:id/favorites/:listingId", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    const userId = await ensureWritableMember(request, board);
    if (!userId) return fail(reply, 401, "unauthorized", "Telegram user id is required");
    const { listingId } = request.params as { listingId: string };
    await options.repo.removeFavorite(board.id, userId, listingId);
    return reply.code(204).send();
  });

  app.post("/v1/boards/:id/listings/:listingId/hide", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    const { listingId } = request.params as { listingId: string };
    const publication = await options.repo.getPublication(board.id, listingId);
    if (!publication) return fail(reply, 404, "not_found", "Listing not found");
    if (!billingActive(board)) {
      return fail(reply, 403, "forbidden", "An active entitlement is required");
    }
    const actor = resolveUser(request);
    const admin = await ensureAdmin(request, board.chatId);
    const owned = actor !== null && publication.authorKey === authorKey(board.secret, actor);
    if (!admin && !owned) return fail(reply, 403, "forbidden", "Only the author or an admin may hide it");
    await options.repo.setVisibility(board.id, listingId, "hidden");
    return { id: listingId, visibility: "hidden" };
  });

  app.post("/v1/boards/:id/listings/:listingId/approve", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    if (!(await ensurePaidAdmin(request, board))) {
      return fail(reply, 403, "forbidden", "An active Administrator entitlement is required");
    }
    const { listingId } = request.params as { listingId: string };
    const publication = await options.repo.getPublication(board.id, listingId);
    if (!publication) return fail(reply, 404, "not_found", "Listing not found");
    const firstActivation = publication.visibility === "pending";
    await options.repo.setVisibility(board.id, listingId, "active");
    if (firstActivation) {
      await enqueueNotificationsForPublication(options.repo, board.id, listingId, now());
    }
    return { id: listingId, visibility: "active" };
  });

  app.post("/v1/boards/:id/blocks", async (request, reply) => {
    const board = await options.repo.getBoard((request.params as { id: string }).id);
    if (!board) return fail(reply, 404, "not_found", "Board not found");
    if (!(await ensurePaidAdmin(request, board))) {
      return fail(reply, 403, "forbidden", "An active Administrator entitlement is required");
    }
    const body = request.body as { telegramUserId?: unknown } | undefined;
    const userId = body?.telegramUserId;
    if (typeof userId !== "string" && typeof userId !== "number") {
      return fail(reply, 422, "invalid_input", "telegramUserId is required");
    }
    await options.repo.blockAuthor(board.id, authorKey(board.secret, userId));
    return reply.code(204).send();
  });

  return app;
}
