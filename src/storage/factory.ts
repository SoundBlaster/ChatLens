import { PgRepository } from "./pg.js";
import type { Repository } from "./repository.js";
import { SqliteRepository } from "./sqlite.js";

export interface RepositoryOptions {
  databaseUrl?: string | undefined;
  sqlitePath?: string;
}

export async function createRepository(options: RepositoryOptions = {}): Promise<Repository> {
  if (options.databaseUrl && options.databaseUrl.trim() !== "") {
    return PgRepository.create(options.databaseUrl);
  }
  return new SqliteRepository(options.sqlitePath ?? ":memory:");
}
