import type {
  AgentMemoryEntry,
  AgentSessionRecord,
  DataFreshness,
  DocumentChunk,
  DomainType,
  IngestionRunSummary,
  IntelligenceSignal,
  KgEdge,
  KgEntity,
  KgEntityType,
  KgRelationType,
  MemoryTier,
  Opportunity,
  OpportunityCategory,
  ResearchHistoryEntry,
  SourceHealthRecord,
  StorageStats,
  UserFeedbackRecord,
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

export interface VectorSearchOptions {
  embeddingModel: string;
  embeddingDimension: number;
  docKind?: "opportunity" | "signal";
  includeExpired?: boolean;
  domain?: DomainType | "All";
  category?: OpportunityCategory | "All";
  geography?: string;
  limit?: number;
  minSimilarity?: number;
}

export interface VectorSearchHitRecord {
  chunk: DocumentChunk;
  similarity: number;
}

export interface EmbeddingCacheExportRecord {
  modelId: string;
  contentHash: string;
  vector: number[];
}

export interface KgSubgraphQueryOptions {
  seedEntityIds?: string[];
  queryTerms?: string[];
  entityType?: KgEntityType;
  maxHops?: number;
  maxNodes?: number;
  maxEdges?: number;
  verifiedOnly?: boolean;
}

export interface KgSubgraphResult {
  entities: KgEntity[];
  edges: KgEdge[];
  totalEntities: number;
  totalEdges: number;
  seedEntityIds: string[];
  degreeByEntity: Record<string, number>;
}

/**
 * Storage abstraction enabling seamless execution across local SQLite / JSON MVP
 * and production PostgreSQL + pgvector without modifying ingestion or research engines.
 */
export interface IntelligenceStore {
  readonly backend: "sqlite" | "json" | "postgres";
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

  // Chunks & Embeddings (Phase 2 & pgvector Phase 4)
  getChunks(options?: {
    docKind?: "opportunity" | "signal";
    includeExpired?: boolean;
    embeddingModel?: string;
  }): Promise<DocumentChunk[]>;
  upsertChunks(chunks: DocumentChunk[]): Promise<number>;
  getCachedEmbedding(modelId: string, contentHash: string): Promise<number[] | null>;
  setCachedEmbedding(modelId: string, contentHash: string, vector: number[]): Promise<void>;
  exportEmbeddingCache(limit?: number): Promise<EmbeddingCacheExportRecord[]>;
  upsertEmbeddingCacheBatch(records: EmbeddingCacheExportRecord[]): Promise<number>;
  searchChunksByVector(
    queryVector: number[],
    options: VectorSearchOptions
  ): Promise<VectorSearchHitRecord[]>;

  // Research History, Sessions & Feedback (Phase 4)
  recordResearchHistory(entry: ResearchHistoryEntry): Promise<void>;
  getResearchHistory(options?: {
    userId?: string;
    workspaceId?: string;
    limit?: number;
  }): Promise<ResearchHistoryEntry[]>;
  upsertAgentSession(session: AgentSessionRecord): Promise<void>;
  getAgentSession(
    sessionId: string,
    userId?: string,
    workspaceId?: string
  ): Promise<AgentSessionRecord | null>;
  listAgentSessions(options?: {
    userId?: string;
    workspaceId?: string;
    limit?: number;
  }): Promise<AgentSessionRecord[]>;
  recordUserFeedback(feedback: UserFeedbackRecord): Promise<void>;
  getUserFeedback(options?: {
    userId?: string;
    targetId?: string;
    limit?: number;
  }): Promise<UserFeedbackRecord[]>;

  // Persistent Agent Memory (Phase 4)
  listMemoryEntries(options: {
    userId: string;
    workspaceId?: string;
    tier?: MemoryTier;
    onlyConfirmed?: boolean;
    limit?: number;
  }): Promise<AgentMemoryEntry[]>;
  listAllMemoryEntries(limit?: number): Promise<AgentMemoryEntry[]>;
  upsertMemoryEntry(entry: AgentMemoryEntry): Promise<AgentMemoryEntry>;
  deleteMemoryEntry(id: string, userId: string, workspaceId?: string): Promise<boolean>;

  // Persistent Knowledge Graph (Phase 4)
  listKgEntities(options?: {
    entityType?: KgEntityType;
    query?: string;
    limit?: number;
  }): Promise<KgEntity[]>;
  upsertKgEntities(entities: KgEntity[]): Promise<number>;
  listKgEdges(options?: {
    entityId?: string;
    relationType?: KgRelationType;
    limit?: number;
  }): Promise<KgEdge[]>;
  upsertKgEdges(edges: KgEdge[]): Promise<number>;
  queryKgSubgraph(options: KgSubgraphQueryOptions): Promise<KgSubgraphResult>;

  // Diagnostics
  getStats(): Promise<StorageStats>;
  close(): Promise<void>;
}
