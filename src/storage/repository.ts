import type {
  Board,
  BoardConfig,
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

export interface OccurrenceInput {
  board: Board;
  chatId: string;
  messageId: number;
  canonicalUrl: string;
  sourceDate: string;
  authorKey: string | null;
  entity: Entity;
  now: Date;
}

export type UpsertStatus = "inserted" | "duplicate" | "quota" | "blocked" | "expired";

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
  q?: string;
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

export interface Repository {
  readonly kind: "sqlite" | "postgres";

  createBoard(input: CreateBoardInput): Promise<Board>;
  getBoard(boardId: string): Promise<Board | null>;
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
