import fs from "node:fs/promises";
import path from "node:path";
import type {
  AgentMemoryEntry,
  AgentSessionRecord,
  DataFreshness,
  DocumentChunk,
  IngestionRunSummary,
  IntelligenceSignal,
  KgEdge,
  KgEntity,
  KgEntityType,
  KgRelationType,
  MemoryTier,
  Opportunity,
  ResearchHistoryEntry,
  SourceHealthRecord,
  StorageStats,
  UserFeedbackRecord,
  UserOpportunityRecord,
  UserProfile,
} from "../../types/index";
import { searchInMemoryChunksSpaceSafe } from "./pgvector";
import type {
  EmbeddingCacheExportRecord,
  IntelligenceStore,
  KgSubgraphQueryOptions,
  KgSubgraphResult,
  OpportunityQueryOptions,
  UpsertOpportunityOutcome,
  UpsertSignalOutcome,
  VectorSearchHitRecord,
  VectorSearchOptions,
} from "./types";

interface JsonDatabaseShape {
  opportunities: Opportunity[];
  signals: IntelligenceSignal[];
  sourceHealth: SourceHealthRecord[];
  ingestionRuns: IngestionRunSummary[];
  savedOpportunities: UserOpportunityRecord[];
  userProfile: UserProfile | null;
  chunks?: DocumentChunk[];
  embeddingCache?: Record<string, number[]>;
  researchHistory?: ResearchHistoryEntry[];
  agentSessions?: AgentSessionRecord[];
  userFeedback?: UserFeedbackRecord[];
  agentMemory?: AgentMemoryEntry[];
  kgEntities?: KgEntity[];
  kgEdges?: KgEdge[];
}

const EMPTY_DB: JsonDatabaseShape = {
  opportunities: [],
  signals: [],
  sourceHealth: [],
  ingestionRuns: [],
  savedOpportunities: [],
  userProfile: null,
  chunks: [],
  embeddingCache: {},
};

/**
 * Atomic JSON file persistence fallback with serialized write queue.
 * Writes to a temporary file and performs an atomic rename so partial writes cannot corrupt state.
 */
export class JsonFileIntelligenceStore implements IntelligenceStore {
  public readonly backend = "json" as const;
  public readonly location: string;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.location = filePath;
  }

  private async readDb(): Promise<JsonDatabaseShape> {
    try {
      const raw = await fs.readFile(this.location, "utf8");
      const parsed = JSON.parse(raw) as Partial<JsonDatabaseShape>;
      return {
        opportunities: parsed.opportunities ?? [],
        signals: parsed.signals ?? [],
        sourceHealth: parsed.sourceHealth ?? [],
        ingestionRuns: parsed.ingestionRuns ?? [],
        savedOpportunities: parsed.savedOpportunities ?? [],
        userProfile: parsed.userProfile ?? null,
        chunks: parsed.chunks ?? [],
        embeddingCache: parsed.embeddingCache ?? {},
      };
    } catch {
      return structuredClone(EMPTY_DB);
    }
  }

  private async withWriteLock<T>(fn: (db: JsonDatabaseShape) => Promise<T> | T): Promise<T> {
    let result!: T;
    const next = this.writeQueue.then(async () => {
      const db = await this.readDb();
      result = await fn(db);
      await fs.mkdir(path.dirname(this.location), { recursive: true });
      const tmpPath = `${this.location}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmpPath, JSON.stringify(db, null, 2), "utf8");
      await fs.rename(tmpPath, this.location);
    });
    this.writeQueue = next.catch(() => {});
    await next;
    return result;
  }

  public async getOpportunities(options: OpportunityQueryOptions = {}): Promise<Opportunity[]> {
    const { includeExpired = true, freshness = "all", sourceId } = options;
    const db = await this.readDb();
    const nowMs = Date.now();
    return db.opportunities
      .map((opp) => {
        const isExpired = Boolean(opp.deadline && !Number.isNaN(Date.parse(opp.deadline)) && Date.parse(opp.deadline) < nowMs);
        const ageHours = opp.retrievedAt ? (nowMs - Date.parse(opp.retrievedAt)) / 3_600_000 : 0;
        const status: DataFreshness = isExpired
          ? "expired"
          : opp.freshnessStatus === "demo"
          ? "demo"
          : ageHours > 24
          ? "cached"
          : opp.freshnessStatus ?? "live";
        return { ...opp, isExpired, freshnessStatus: status };
      })
      .filter((opp) => (includeExpired ? true : !opp.isExpired))
      .filter((opp) => (freshness === "all" ? true : opp.freshnessStatus === freshness))
      .filter((opp) => (sourceId ? opp.sourceId === sourceId : true))
      .sort((a, b) => b.scores.totalOpportunityScore - a.scores.totalOpportunityScore);
  }

  public async getOpportunityById(id: string): Promise<Opportunity | null> {
    const list = await this.getOpportunities({ includeExpired: true });
    return list.find((o) => o.id === id) ?? null;
  }

  public async upsertOpportunities(items: Opportunity[]): Promise<UpsertOpportunityOutcome> {
    return this.withWriteLock((db) => {
      let inserted = 0;
      let updated = 0;
      let duplicatesSkipped = 0;

      for (const item of items) {
        const idx = db.opportunities.findIndex(
          (existing) =>
            existing.id === item.id ||
            (item.canonicalKey && existing.canonicalKey === item.canonicalKey) ||
            (item.originalSourceUrl && existing.originalSourceUrl === item.originalSourceUrl)
        );
        if (idx >= 0) {
          const existing = db.opportunities[idx];
          if (item.contentFingerprint && existing.contentFingerprint === item.contentFingerprint) {
            db.opportunities[idx] = { ...existing, lastVerifiedAt: new Date().toISOString() };
            duplicatesSkipped++;
          } else {
            db.opportunities[idx] = { ...item, id: existing.id };
            updated++;
          }
        } else {
          db.opportunities.push(item);
          inserted++;
        }
      }
      return { inserted, updated, duplicatesSkipped };
    });
  }

  public async markExpiredOpportunities(nowIso = new Date().toISOString()): Promise<number> {
    return this.withWriteLock((db) => {
      const nowMs = Date.parse(nowIso);
      let count = 0;
      db.opportunities = db.opportunities.map((opp) => {
        if (opp.deadline && !opp.isExpired) {
          const dMs = Date.parse(opp.deadline);
          if (!Number.isNaN(dMs) && dMs < nowMs) {
            count++;
            return { ...opp, isExpired: true, freshnessStatus: "expired" };
          }
        }
        return opp;
      });
      return count;
    });
  }

  public async getSignals(
    options: { freshness?: DataFreshness | "all"; sourceId?: string } = {}
  ): Promise<IntelligenceSignal[]> {
    const { freshness = "all", sourceId } = options;
    const db = await this.readDb();
    return db.signals
      .filter((s) => (freshness === "all" ? true : (s.freshnessStatus ?? "live") === freshness))
      .filter((s) => (sourceId ? s.sourceId === sourceId : true));
  }

  public async upsertSignals(items: IntelligenceSignal[]): Promise<UpsertSignalOutcome> {
    return this.withWriteLock((db) => {
      let inserted = 0;
      let updated = 0;
      let duplicatesSkipped = 0;

      for (const sig of items) {
        const idx = db.signals.findIndex((s) => s.id === sig.id || s.sourceUrl === sig.sourceUrl);
        if (idx >= 0) {
          if (db.signals[idx].title === sig.title && db.signals[idx].summary === sig.summary) {
            duplicatesSkipped++;
          } else {
            db.signals[idx] = { ...sig, id: db.signals[idx].id };
            updated++;
          }
        } else {
          db.signals.push(sig);
          inserted++;
        }
      }
      return { inserted, updated, duplicatesSkipped };
    });
  }

  public async getSourceHealth(): Promise<SourceHealthRecord[]> {
    const db = await this.readDb();
    return db.sourceHealth;
  }

  public async upsertSourceHealth(record: SourceHealthRecord): Promise<void> {
    await this.withWriteLock((db) => {
      const idx = db.sourceHealth.findIndex((s) => s.sourceId === record.sourceId);
      if (idx >= 0) {
        db.sourceHealth[idx] = record;
      } else {
        db.sourceHealth.push(record);
      }
    });
  }

  public async recordIngestionRun(run: IngestionRunSummary): Promise<void> {
    await this.withWriteLock((db) => {
      db.ingestionRuns.unshift(run);
      db.ingestionRuns = db.ingestionRuns.slice(0, 100);
    });
  }

  public async getIngestionHistory(limit = 20): Promise<IngestionRunSummary[]> {
    const db = await this.readDb();
    return db.ingestionRuns.slice(0, limit);
  }

  public async getSavedOpportunities(): Promise<UserOpportunityRecord[]> {
    const db = await this.readDb();
    return db.savedOpportunities;
  }

  public async upsertSavedOpportunity(record: UserOpportunityRecord): Promise<UserOpportunityRecord> {
    return this.withWriteLock((db) => {
      const idx = db.savedOpportunities.findIndex((r) => r.opportunityId === record.opportunityId);
      if (idx >= 0) {
        db.savedOpportunities[idx] = record;
      } else {
        db.savedOpportunities.unshift(record);
      }
      return record;
    });
  }

  public async getUserProfile(): Promise<UserProfile | null> {
    const db = await this.readDb();
    return db.userProfile;
  }

  public async saveUserProfile(profile: UserProfile): Promise<UserProfile> {
    return this.withWriteLock((db) => {
      db.userProfile = profile;
      return profile;
    });
  }

  public async getChunks(
    options: { docKind?: "opportunity" | "signal"; includeExpired?: boolean; embeddingModel?: string } = {}
  ): Promise<DocumentChunk[]> {
    const { docKind, includeExpired = true, embeddingModel } = options;
    const db = await this.readDb();
    return (db.chunks ?? []).filter((c) => {
      if (docKind && c.docKind !== docKind) return false;
      if (!includeExpired && c.metadata.isExpired) return false;
      if (embeddingModel && c.embeddingModel !== embeddingModel) return false;
      return true;
    });
  }

  public async upsertChunks(chunks: DocumentChunk[]): Promise<number> {
    if (chunks.length === 0) return 0;
    return this.withWriteLock((db) => {
      const existing = new Map((db.chunks ?? []).map((c) => [c.chunkId, c]));
      for (const chunk of chunks) {
        existing.set(chunk.chunkId, chunk);
      }
      db.chunks = Array.from(existing.values());
      return chunks.length;
    });
  }

  public async getCachedEmbedding(modelId: string, contentHash: string): Promise<number[] | null> {
    const db = await this.readDb();
    return db.embeddingCache?.[`${modelId}::${contentHash}`] ?? null;
  }

  public async setCachedEmbedding(
    modelId: string,
    contentHash: string,
    vector: number[]
  ): Promise<void> {
    await this.withWriteLock((db) => {
      if (!db.embeddingCache) db.embeddingCache = {};
      db.embeddingCache[`${modelId}::${contentHash}`] = vector;
    });
  }

  public async exportEmbeddingCache(limit = 5000): Promise<EmbeddingCacheExportRecord[]> {
    const db = await this.readDb();
    const out: EmbeddingCacheExportRecord[] = [];
    for (const [k, vector] of Object.entries(db.embeddingCache ?? {})) {
      const idx = k.indexOf("::");
      if (idx <= 0) continue;
      out.push({
        modelId: k.slice(0, idx),
        contentHash: k.slice(idx + 2),
        vector,
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  public async upsertEmbeddingCacheBatch(records: EmbeddingCacheExportRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    return this.withWriteLock((db) => {
      if (!db.embeddingCache) db.embeddingCache = {};
      for (const r of records) {
        db.embeddingCache[`${r.modelId}::${r.contentHash}`] = r.vector;
      }
      return records.length;
    });
  }

  public async searchChunksByVector(
    queryVector: number[],
    options: VectorSearchOptions
  ): Promise<VectorSearchHitRecord[]> {
    if (queryVector.length !== options.embeddingDimension) {
      throw new Error(
        `Embedding dimension mismatch: query has ${queryVector.length}, expected ${options.embeddingDimension}.`
      );
    }
    const chunks = await this.getChunks({
      docKind: options.docKind,
      includeExpired: options.includeExpired ?? false,
      embeddingModel: options.embeddingModel,
    });
    return searchInMemoryChunksSpaceSafe(queryVector, options.embeddingModel, chunks, options);
  }

  public async recordResearchHistory(entry: ResearchHistoryEntry): Promise<void> {
    await this.withWriteLock((db) => {
      const list = db.researchHistory ?? [];
      const idx = list.findIndex((h) => h.id === entry.id);
      if (idx >= 0) list[idx] = entry;
      else list.unshift(entry);
      db.researchHistory = list.slice(0, 200);
    });
  }

  public async getResearchHistory(
    options: { userId?: string; workspaceId?: string; limit?: number } = {}
  ): Promise<ResearchHistoryEntry[]> {
    const db = await this.readDb();
    return (db.researchHistory ?? [])
      .filter((h) => (!options.userId || h.userId === options.userId) && (!options.workspaceId || h.workspaceId === options.workspaceId))
      .slice(0, options.limit ?? 25);
  }

  public async upsertAgentSession(session: AgentSessionRecord): Promise<void> {
    await this.withWriteLock((db) => {
      const list = db.agentSessions ?? [];
      const idx = list.findIndex((s) => s.sessionId === session.sessionId);
      if (idx >= 0) list[idx] = session;
      else list.unshift(session);
      db.agentSessions = list.slice(0, 200);
    });
  }

  public async getAgentSession(
    sessionId: string,
    userId?: string,
    workspaceId?: string
  ): Promise<AgentSessionRecord | null> {
    const db = await this.readDb();
    return (
      (db.agentSessions ?? []).find(
        (s) =>
          s.sessionId === sessionId &&
          (!userId || s.userId === userId) &&
          (!workspaceId || s.workspaceId === workspaceId)
      ) ?? null
    );
  }

  public async listAgentSessions(
    options: { userId?: string; workspaceId?: string; limit?: number } = {}
  ): Promise<AgentSessionRecord[]> {
    const db = await this.readDb();
    return (db.agentSessions ?? [])
      .filter((s) => (!options.userId || s.userId === options.userId) && (!options.workspaceId || s.workspaceId === options.workspaceId))
      .slice(0, options.limit ?? 20);
  }

  public async recordUserFeedback(feedback: UserFeedbackRecord): Promise<void> {
    await this.withWriteLock((db) => {
      const list = db.userFeedback ?? [];
      list.unshift(feedback);
      db.userFeedback = list.slice(0, 500);
    });
  }

  public async getUserFeedback(
    options: { userId?: string; targetId?: string; limit?: number } = {}
  ): Promise<UserFeedbackRecord[]> {
    const db = await this.readDb();
    return (db.userFeedback ?? [])
      .filter((f) => (!options.userId || f.userId === options.userId) && (!options.targetId || f.targetId === options.targetId))
      .slice(0, options.limit ?? 50);
  }

  public async listMemoryEntries(options: {
    userId: string;
    workspaceId?: string;
    tier?: MemoryTier;
    onlyConfirmed?: boolean;
    limit?: number;
  }): Promise<AgentMemoryEntry[]> {
    const db = await this.readDb();
    const nowIso = new Date().toISOString();
    return (db.agentMemory ?? [])
      .filter(
        (m) =>
          m.userId === options.userId &&
          (!options.workspaceId || m.workspaceId === options.workspaceId) &&
          (!options.tier || m.tier === options.tier) &&
          (!options.onlyConfirmed || m.confirmed) &&
          (!m.expiresAt || m.expiresAt > nowIso)
      )
      .slice(0, options.limit ?? 50);
  }

  public async listAllMemoryEntries(limit = 5000): Promise<AgentMemoryEntry[]> {
    const db = await this.readDb();
    return (db.agentMemory ?? []).slice(0, limit);
  }

  public async upsertMemoryEntry(entry: AgentMemoryEntry): Promise<AgentMemoryEntry> {
    return this.withWriteLock((db) => {
      const list = db.agentMemory ?? [];
      const idx = list.findIndex(
        (m) =>
          m.userId === entry.userId &&
          m.workspaceId === entry.workspaceId &&
          m.tier === entry.tier &&
          m.memoryKey === entry.memoryKey
      );
      if (idx >= 0) list[idx] = entry;
      else list.unshift(entry);
      db.agentMemory = list;
      return entry;
    });
  }

  public async deleteMemoryEntry(
    id: string,
    userId: string,
    workspaceId?: string
  ): Promise<boolean> {
    return this.withWriteLock((db) => {
      const list = db.agentMemory ?? [];
      const before = list.length;
      db.agentMemory = list.filter(
        (m) => !(m.id === id && m.userId === userId && (!workspaceId || m.workspaceId === workspaceId))
      );
      return db.agentMemory.length < before;
    });
  }

  public async listKgEntities(
    options: { entityType?: KgEntityType; query?: string; limit?: number } = {}
  ): Promise<KgEntity[]> {
    const db = await this.readDb();
    const q = options.query?.trim().toLowerCase();
    return (db.kgEntities ?? [])
      .filter(
        (e) =>
          (!options.entityType || e.entityType === options.entityType) &&
          (!q || e.name.toLowerCase().includes(q) || e.normalizedKey.toLowerCase().includes(q))
      )
      .slice(0, options.limit ?? 200);
  }

  public async upsertKgEntities(entities: KgEntity[]): Promise<number> {
    if (entities.length === 0) return 0;
    return this.withWriteLock((db) => {
      const map = new Map((db.kgEntities ?? []).map((e) => [e.normalizedKey, e]));
      for (const ent of entities) map.set(ent.normalizedKey, ent);
      db.kgEntities = Array.from(map.values());
      return entities.length;
    });
  }

  public async listKgEdges(
    options: { entityId?: string; relationType?: KgRelationType; limit?: number } = {}
  ): Promise<KgEdge[]> {
    const db = await this.readDb();
    return (db.kgEdges ?? [])
      .filter(
        (e) =>
          (!options.entityId || e.sourceEntityId === options.entityId || e.targetEntityId === options.entityId) &&
          (!options.relationType || e.relationType === options.relationType)
      )
      .slice(0, options.limit ?? 400);
  }

  public async upsertKgEdges(edges: KgEdge[]): Promise<number> {
    if (edges.length === 0) return 0;
    return this.withWriteLock((db) => {
      const map = new Map((db.kgEdges ?? []).map((e) => [e.id, e]));
      for (const edge of edges) map.set(edge.id, edge);
      db.kgEdges = Array.from(map.values());
      return edges.length;
    });
  }

  public async queryKgSubgraph(options: KgSubgraphQueryOptions): Promise<KgSubgraphResult> {
    const db = await this.readDb();
    const allEntities = db.kgEntities ?? [];
    const allEdges = db.kgEdges ?? [];
    const maxHops = Math.min(3, Math.max(1, options.maxHops ?? 2));
    const maxNodes = Math.max(10, options.maxNodes ?? 150);
    const maxEdges = Math.max(10, options.maxEdges ?? 250);

    const degreeAll: Record<string, number> = {};
    for (const e of allEdges) {
      degreeAll[e.sourceEntityId] = (degreeAll[e.sourceEntityId] ?? 0) + 1;
      degreeAll[e.targetEntityId] = (degreeAll[e.targetEntityId] ?? 0) + 1;
    }

    const terms = (options.queryTerms ?? []).map((t) => t.trim().toLowerCase()).filter((t) => t.length >= 2);
    const seedSet = new Set<string>(options.seedEntityIds ?? []);
    if (seedSet.size === 0) {
      for (const ent of allEntities) {
        if (options.entityType && ent.entityType !== options.entityType) continue;
        if (terms.length === 0) {
          seedSet.add(ent.id);
          if (seedSet.size >= 8) break;
        } else {
          const hay = `${ent.name} ${ent.normalizedKey} ${ent.aliases.join(" ")}`.toLowerCase();
          if (terms.some((t) => hay.includes(t))) {
            seedSet.add(ent.id);
            if (seedSet.size >= 16) break;
          }
        }
      }
    }

    const visitedNodes = new Set<string>(seedSet);
    let frontier = Array.from(seedSet);
    const collectedEdges = new Map<string, KgEdge>();

    for (let hop = 0; hop < maxHops && frontier.length > 0 && collectedEdges.size < maxEdges; hop++) {
      const frontierSet = new Set(frontier);
      const nextFrontier = new Set<string>();
      for (const edge of allEdges) {
        if (options.verifiedOnly && edge.verificationStatus !== "verified_evidence") continue;
        if (!frontierSet.has(edge.sourceEntityId) && !frontierSet.has(edge.targetEntityId)) continue;
        collectedEdges.set(edge.id, edge);
        if (!visitedNodes.has(edge.sourceEntityId) && visitedNodes.size < maxNodes) {
          visitedNodes.add(edge.sourceEntityId);
          nextFrontier.add(edge.sourceEntityId);
        }
        if (!visitedNodes.has(edge.targetEntityId) && visitedNodes.size < maxNodes) {
          visitedNodes.add(edge.targetEntityId);
          nextFrontier.add(edge.targetEntityId);
        }
        if (collectedEdges.size >= maxEdges) break;
      }
      frontier = Array.from(nextFrontier);
    }

    const entById = new Map(allEntities.map((e) => [e.id, e]));
    const subEntities = Array.from(visitedNodes)
      .map((id) => entById.get(id))
      .filter((e): e is KgEntity => Boolean(e))
      .slice(0, maxNodes);

    const degreeByEntity: Record<string, number> = {};
    for (const ent of subEntities) {
      degreeByEntity[ent.id] = degreeAll[ent.id] ?? 0;
    }

    return {
      entities: subEntities,
      edges: Array.from(collectedEdges.values()),
      totalEntities: allEntities.length,
      totalEdges: allEdges.length,
      seedEntityIds: Array.from(seedSet),
      degreeByEntity,
    };
  }

  public async getStats(): Promise<StorageStats> {
    const opps = await this.getOpportunities({ includeExpired: true });
    const sigs = await this.getSignals();
    const runs = await this.getIngestionHistory(20);
    const lastSuccessRun = runs.find((r) => r.sourcesSucceeded > 0) ?? null;
    return {
      backend: "json",
      location: this.location,
      totalOpportunities: opps.length,
      liveOpportunities: opps.filter((o) => o.freshnessStatus === "live").length,
      cachedOpportunities: opps.filter((o) => o.freshnessStatus === "cached").length,
      expiredOpportunities: opps.filter((o) => o.freshnessStatus === "expired" || o.isExpired).length,
      totalSignals: sigs.length,
      liveSignals: sigs.length,
      lastSuccessfulSyncAt: lastSuccessRun?.completedAt ?? null,
      totalIngestionRuns: runs.length,
    };
  }

  public async close(): Promise<void> {
    await this.writeQueue;
  }
}
