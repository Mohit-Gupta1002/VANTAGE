import path from "node:path";
import { logEvent } from "../logging/logger";
import type { IntelligenceStore } from "./types";
import { SqliteIntelligenceStore } from "./sqliteStore";
import { JsonFileIntelligenceStore } from "./jsonStore";

let cachedStore: IntelligenceStore | null = null;

export function getDefaultDbPath(): string {
  const configured = process.env.VANTAGE_DB_PATH?.trim();
  if (configured) return path.resolve(configured);
  return path.join(process.cwd(), "data", "vantage.db");
}

export function createStore(options?: { dbPath?: string; backend?: "sqlite" | "json" }): IntelligenceStore {
  const preferredBackend = options?.backend ?? (process.env.VANTAGE_STORAGE_BACKEND === "json" ? "json" : "sqlite");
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

export type { IntelligenceStore, OpportunityQueryOptions, UpsertOpportunityOutcome, UpsertSignalOutcome } from "./types";
