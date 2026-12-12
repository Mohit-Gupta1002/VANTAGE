import fs from "node:fs/promises";
import path from "node:path";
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
import type {
  IntelligenceStore,
  OpportunityQueryOptions,
  UpsertOpportunityOutcome,
  UpsertSignalOutcome,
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
    options: { docKind?: "opportunity" | "signal"; includeExpired?: boolean } = {}
  ): Promise<DocumentChunk[]> {
    const { docKind, includeExpired = true } = options;
    const db = await this.readDb();
    return (db.chunks ?? []).filter((c) => {
      if (docKind && c.docKind !== docKind) return false;
      if (!includeExpired && c.metadata.isExpired) return false;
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
