import type {
  Board,
  BoardConfig,
  CatalogFilters,
  Entity,
  SourceStatus,
  Visibility,
} from "../domain/types.js";

export interface Listing {
  id: string;
  boardId: string;
  chatId: string;
  messageId: number;
  canonicalUrl: string;
  authorKey: string | null;
  sourceDate: string;
  expiresAt: string;
  visibility: Visibility;
  sourceStatus: SourceStatus;
  entity: Entity;
}

export interface CreateBoardInput {
  config: BoardConfig;
  secret: string;
  now: string;
}

export interface Payment {
  telegramPaymentChargeId: string;
  providerPaymentChargeId: string | null;
  boardId: string;
  telegramUserId: string;
  amount: number;
  currency: string;
  paidAt: string;
  expiresAt: string;
  refundedAt: string | null;
}

export interface RecordPaymentInput {
  boardId: string;
  telegramUserId: string;
  amount: number;
  currency: string;
  telegramPaymentChargeId: string;
  providerPaymentChargeId: string | null;
  reportedExpiresAt?: string | null;
  now: Date;
}

export type RecordPaymentOutcome =
  | { status: "recorded"; payment: Payment }
  | { status: "duplicate"; payment: Payment }
  | { status: "board_missing" };

export interface OccurrenceInput {
  board: Board;
  chatId: string;
  messageId: number;
  canonicalUrl: string;
  sourceDate: string;
  authorKey: string | null;
  entity: Entity;
  evictOverQuota?: boolean;
  now: Date;
}

export type UpsertStatus = "inserted" | "duplicate" | "quota" | "blocked" | "expired";

export class BoardExistsError extends Error {
  constructor() {
    super("A board already exists for this chat/topic");
    this.name = "BoardExistsError";
  }
}

export interface UpsertOutcome {
  status: UpsertStatus;
  id?: string;
}

export interface CatalogCursor {
  sourceDate: string;
  id: string;
}

export interface ListCatalogInput {
  boardId: string;
  now: Date;
  limit: number;
  cursor?: CatalogCursor | null;
  filters?: CatalogFilters;
}

export interface ListCatalogResult {
  items: Listing[];
  nextCursor: CatalogCursor | null;
}

export interface ImportedPublication {
  canonicalUrl: string;
  sourceDate: string;
  visibility: Visibility;
  sourceStatus: SourceStatus;
  entity: Entity;
  authorKey: string | null;
}

export interface EnrichmentJob {
  id: string;
  boardId: string;
  publicationId: string;
  url: string;
  attempts: number;
  notifySubscriptions: boolean;
}

export interface EnqueueEnrichmentInput {
  boardId: string;
  publicationId: string;
  url: string;
  now: Date;
  notifySubscriptions?: boolean;
}

export interface Subscription {
  id: string;
  boardId: string;
  telegramUserId: string;
  filter: CatalogFilters;
  enabled: boolean;
  createdAt: string;
}

export interface CreateSubscriptionInput {
  boardId: string;
  telegramUserId: string;
  filter: CatalogFilters;
  enabled: boolean;
  now: Date;
}

export interface NotificationJob {
  id: string;
  boardId: string;
  subscriptionId: string;
  publicationId: string;
  telegramUserId: string;
  attempts: number;
}

export interface EnqueueNotificationInput {
  boardId: string;
  subscriptionId: string;
  publicationId: string;
  telegramUserId: string;
  now: Date;
}

export interface Repository {
  readonly kind: "sqlite" | "postgres";

  createBoard(input: CreateBoardInput): Promise<Board>;
  getBoard(boardId: string): Promise<Board | null>;
  recordPayment(input: RecordPaymentInput): Promise<RecordPaymentOutcome>;
  getPayment(telegramPaymentChargeId: string): Promise<Payment | null>;
  refundPayment(telegramPaymentChargeId: string, now: Date): Promise<Payment | null>;
  listPayments(boardId: string): Promise<Payment[]>;
  findBoardByChat(chatId: string, topicId: string | null): Promise<Board | null>;
  updateBoardConfig(
    boardId: string,
    expectedVersion: number,
    config: BoardConfig,
    now: string,
  ): Promise<{ version: number } | "conflict" | null>;

  recordEvent(
    botInstanceId: string,
    updateId: number,
    payload: unknown,
  ): Promise<{ duplicate: boolean }>;

  upsertOccurrence(input: OccurrenceInput): Promise<UpsertOutcome>;
  reconcileEdit(
    boardId: string,
    chatId: string,
    messageId: number,
    keepUrls: readonly string[],
    now: Date,
  ): Promise<number>;
  listOccurrences(boardId: string, chatId: string, messageId: number): Promise<Listing[]>;
  getPublication(boardId: string, id: string): Promise<Listing | null>;

  listCatalog(input: ListCatalogInput): Promise<ListCatalogResult>;
  listAllPublications(boardId: string): Promise<Listing[]>;
  importPublications(
    board: Board,
    records: readonly ImportedPublication[],
    now: Date,
  ): Promise<{ imported: number; skipped: number }>;
  listMine(boardId: string, authorKey: string, now: Date): Promise<Listing[]>;
  setVisibility(boardId: string, id: string, visibility: Visibility): Promise<boolean>;

  enqueueEnrichment(input: EnqueueEnrichmentInput): Promise<void>;
  leaseJob(now: Date, leaseMs: number): Promise<EnrichmentJob | null>;
  completeJob(id: string, now: Date): Promise<void>;
  retryJob(id: string, runAt: Date): Promise<void>;
  failJob(id: string, now: Date): Promise<void>;
  skipJob(id: string, now: Date): Promise<void>;

  upsertSubscription(input: CreateSubscriptionInput): Promise<Subscription>;
  listSubscriptions(boardId: string, telegramUserId: string): Promise<Subscription[]>;
  listEnabledSubscriptions(boardId: string): Promise<Subscription[]>;
  getSubscription(boardId: string, id: string): Promise<Subscription | null>;
  deleteSubscription(boardId: string, telegramUserId: string, id: string): Promise<boolean>;

  enqueueNotification(input: EnqueueNotificationInput): Promise<void>;
  leaseNotification(now: Date, leaseMs: number): Promise<NotificationJob | null>;
  updatePublicationSource(
    boardId: string,
    publicationId: string,
    entity: Entity,
    sourceStatus: SourceStatus,
    now: Date,
  ): Promise<void>;

  addFavorite(boardId: string, telegramUserId: string, publicationId: string): Promise<boolean>;
  removeFavorite(
    boardId: string,
    telegramUserId: string,
    publicationId: string,
  ): Promise<boolean>;
  listFavorites(boardId: string, telegramUserId: string, now: Date): Promise<Listing[]>;

  blockAuthor(boardId: string, authorKey: string): Promise<void>;
  isBlocked(boardId: string, authorKey: string): Promise<boolean>;

  close(): Promise<void>;
}
