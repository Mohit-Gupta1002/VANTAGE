import type {
  DataFreshness,
  DocumentChunk,
  IngestionRunSummary,
  IntelligenceSignal,
  Opportunity,
  SourceHealthRecord,
  StorageStats,
  UserOpportunityRecord,
  UserProfile,
} from "../../types/index";

export interface UpsertOpportunityOutcome {
  inserted: number;
  updated: number;
  duplicatesSkipped: number;
}

export interface UpsertSignalOutcome {
  inserted: number;
  updated: number;
  duplicatesSkipped: number;
}

export interface OpportunityQueryOptions {
  includeExpired?: boolean;
  freshness?: DataFreshness | "all";
  sourceId?: string;
}

/**
 * Storage abstraction enabling seamless migration from local SQLite / JSON MVP
 * to PostgreSQL or Supabase in Phase 4 without modifying the ingestion or research engines.
 */
export interface IntelligenceStore {
  readonly backend: "sqlite" | "json";
  readonly location: string;

  // Opportunities
  getOpportunities(options?: OpportunityQueryOptions): Promise<Opportunity[]>;
  getOpportunityById(id: string): Promise<Opportunity | null>;
  upsertOpportunities(items: Opportunity[]): Promise<UpsertOpportunityOutcome>;
  markExpiredOpportunities(nowIso?: string): Promise<number>;

  // Signals
  getSignals(options?: { freshness?: DataFreshness | "all"; sourceId?: string }): Promise<IntelligenceSignal[]>;
  upsertSignals(items: IntelligenceSignal[]): Promise<UpsertSignalOutcome>;

  // Source Health & Ingestion Runs
  getSourceHealth(): Promise<SourceHealthRecord[]>;
  upsertSourceHealth(record: SourceHealthRecord): Promise<void>;
  recordIngestionRun(run: IngestionRunSummary): Promise<void>;
  getIngestionHistory(limit?: number): Promise<IngestionRunSummary[]>;

  // User Saved Tracker & Profile
  getSavedOpportunities(): Promise<UserOpportunityRecord[]>;
  upsertSavedOpportunity(record: UserOpportunityRecord): Promise<UserOpportunityRecord>;
  getUserProfile(): Promise<UserProfile | null>;
  saveUserProfile(profile: UserProfile): Promise<UserProfile>;

  // Chunks & Embeddings (Phase 2)
  getChunks(options?: { docKind?: "opportunity" | "signal"; includeExpired?: boolean }): Promise<DocumentChunk[]>;
  upsertChunks(chunks: DocumentChunk[]): Promise<number>;
  getCachedEmbedding(modelId: string, contentHash: string): Promise<number[] | null>;
  setCachedEmbedding(modelId: string, contentHash: string, vector: number[]): Promise<void>;

  // Diagnostics
  getStats(): Promise<StorageStats>;
  close(): Promise<void>;
}
