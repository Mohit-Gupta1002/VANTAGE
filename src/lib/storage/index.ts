import path from "node:path";
import { logEvent } from "../logging/logger";
import type { IntelligenceStore } from "./types";
import { SqliteIntelligenceStore } from "./sqliteStore";
import { JsonFileIntelligenceStore } from "./jsonStore";
import { PostgresIntelligenceStore } from "./postgresStore";

let cachedStore: IntelligenceStore | null = null;

export function getDefaultDbPath(): string {
  const configured = process.env.VANTAGE_DB_PATH?.trim();
  if (configured) return path.resolve(configured);
  return path.join(process.cwd(), "data", "vantage.db");
}

export function createStore(options?: {
  dbPath?: string;
  backend?: "sqlite" | "json" | "postgres";
  databaseUrl?: string;
}): IntelligenceStore {
  const envBackend = process.env.VANTAGE_STORAGE_BACKEND?.trim().toLowerCase();
  const pgUrl = (options?.databaseUrl ?? process.env.DATABASE_URL ?? "").trim();
  const hasRealPgUrl =
    Boolean(pgUrl) && !pgUrl.includes("user:password@localhost");

  const preferredBackend: "sqlite" | "json" | "postgres" =
    options?.backend ??
    (envBackend === "postgres" || (hasRealPgUrl && envBackend !== "sqlite" && envBackend !== "json")
      ? "postgres"
      : envBackend === "json"
      ? "json"
      : "sqlite");

  if (preferredBackend === "postgres") {
    if (!pgUrl) {
      logEvent("warn", "postgres_requested_without_database_url_falling_back_sqlite", {});
    } else {
      return new PostgresIntelligenceStore(pgUrl);
    }
  }

  const targetPath = options?.dbPath ?? getDefaultDbPath();

  if (preferredBackend === "json") {
    const jsonPath = targetPath.endsWith(".json") ? targetPath : targetPath.replace(/\.db$/i, ".json");
    return new JsonFileIntelligenceStore(jsonPath);
  }

  try {
    return new SqliteIntelligenceStore(targetPath);
  } catch (err) {
    logEvent("warn", "sqlite_init_failed_falling_back_to_json", {
      error: err instanceof Error ? err.message : String(err),
    });
    const jsonPath = targetPath.endsWith(".json") ? targetPath : targetPath.replace(/\.db$/i, ".json");
    return new JsonFileIntelligenceStore(jsonPath);
  }
}

export function getIntelligenceStore(): IntelligenceStore {
  if (!cachedStore) {
    cachedStore = createStore();
  }
  return cachedStore;
}

export async function resetIntelligenceStore(): Promise<void> {
  if (cachedStore) {
    await cachedStore.close();
    cachedStore = null;
  }
}

export { PostgresIntelligenceStore } from "./postgresStore";
export { migrateSqliteToPostgres, type SqliteToPostgresMigrationReport } from "./migrateSqliteToPostgres";
export {
  formatPgVectorLiteral,
  resolveEmbeddingSpace,
  assertCompatibleEmbeddingSpace,
} from "./pgvector";
export type {
  IntelligenceStore,
  OpportunityQueryOptions,
  UpsertOpportunityOutcome,
  UpsertSignalOutcome,
  VectorSearchHitRecord,
  VectorSearchOptions,
} from "./types";
