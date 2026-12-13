import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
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

const DEFAULT_STALE_HOURS = 24;

function computeEffectiveFreshness(
  storedFreshness: DataFreshness | undefined,
  deadline: string | null | undefined,
  retrievedAt: string | undefined,
  nowMs: number
): { freshness: DataFreshness; isExpired: boolean } {
  if (storedFreshness === "demo") {
    return { freshness: "demo", isExpired: false };
  }

  if (deadline) {
    const deadlineMs = Date.parse(deadline);
    if (!Number.isNaN(deadlineMs) && deadlineMs < nowMs) {
      return { freshness: "expired", isExpired: true };
    }
  }

  if (retrievedAt) {
    const retrievedMs = Date.parse(retrievedAt);
    if (!Number.isNaN(retrievedMs)) {
      const ageHours = (nowMs - retrievedMs) / 3_600_000;
      if (ageHours > DEFAULT_STALE_HOURS) {
        return { freshness: "cached", isExpired: false };
      }
    }
  }

  return { freshness: storedFreshness ?? "live", isExpired: false };
}

export class SqliteIntelligenceStore implements IntelligenceStore {
  public readonly backend = "sqlite" as const;
  public readonly location: string;
  private db: DatabaseSync;

  constructor(dbPath: string) {
    this.location = dbPath;
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initializeSchema();
  }

  private initializeSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS opportunities (
        id TEXT PRIMARY KEY,
        canonical_key TEXT UNIQUE,
        original_source_url TEXT,
        content_fingerprint TEXT,
        source_id TEXT,
        title TEXT NOT NULL,
        organization TEXT,
        category TEXT NOT NULL,
        geography TEXT NOT NULL,
        remote_availability TEXT,
        published_at TEXT,
        deadline TEXT,
        retrieved_at TEXT NOT NULL,
        last_verified_at TEXT NOT NULL,
        freshness_status TEXT NOT NULL,
        is_expired INTEGER NOT NULL DEFAULT 0,
        is_sample_data INTEGER NOT NULL DEFAULT 0,
        total_score INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_opp_source ON opportunities(source_id);
      CREATE INDEX IF NOT EXISTS idx_opp_url ON opportunities(original_source_url);
      CREATE INDEX IF NOT EXISTS idx_opp_fp ON opportunities(content_fingerprint);
      CREATE INDEX IF NOT EXISTS idx_opp_deadline ON opportunities(deadline);

      CREATE TABLE IF NOT EXISTS signals (
        id TEXT PRIMARY KEY,
        canonical_key TEXT UNIQUE,
        source_id TEXT,
        source_url TEXT NOT NULL,
        domain TEXT NOT NULL,
        published_at TEXT NOT NULL,
        retrieved_at TEXT NOT NULL,
        freshness_status TEXT NOT NULL,
        evidence_quality INTEGER NOT NULL DEFAULT 0,
        is_sample_data INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sig_domain ON signals(domain);
      CREATE INDEX IF NOT EXISTS idx_sig_url ON signals(source_url);

      CREATE TABLE IF NOT EXISTS source_health (
        source_id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ingestion_runs (
        run_id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        completed_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_opportunities (
        id TEXT PRIMARY KEY,
        opportunity_id TEXT UNIQUE NOT NULL,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_profiles (
        id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS document_chunks (
        chunk_id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL,
        doc_kind TEXT NOT NULL,
        section TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        is_expired INTEGER NOT NULL DEFAULT 0,
        embedding_model TEXT,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chunks_doc ON document_chunks(doc_id);
      CREATE INDEX IF NOT EXISTS idx_chunks_kind ON document_chunks(doc_kind, is_expired);

      CREATE TABLE IF NOT EXISTS embedding_cache (
        cache_key TEXT PRIMARY KEY,
        model_id TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        vector_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS research_history (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sqlite_hist_user ON research_history(user_id, workspace_id, created_at);

      CREATE TABLE IF NOT EXISTS agent_sessions (
        session_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sqlite_sess_user ON agent_sessions(user_id, workspace_id, updated_at);

      CREATE TABLE IF NOT EXISTS user_feedback (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_memory (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        tier TEXT NOT NULL,
        memory_key TEXT NOT NULL,
        confirmed INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        UNIQUE(user_id, workspace_id, tier, memory_key)
      );
      CREATE INDEX IF NOT EXISTS idx_sqlite_mem_user ON agent_memory(user_id, workspace_id, tier);

      CREATE TABLE IF NOT EXISTS kg_entities (
        id TEXT PRIMARY KEY,
        normalized_key TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        verification_status TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sqlite_kg_ent_type ON kg_entities(entity_type, normalized_key);

      CREATE TABLE IF NOT EXISTS kg_edges (
        id TEXT PRIMARY KEY,
        source_entity_id TEXT NOT NULL,
        target_entity_id TEXT NOT NULL,
        relation_type TEXT NOT NULL,
        verification_status TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sqlite_kg_edge_src ON kg_edges(source_entity_id);
      CREATE INDEX IF NOT EXISTS idx_sqlite_kg_edge_tgt ON kg_edges(target_entity_id);
    `);
  }

  public async getOpportunities(options: OpportunityQueryOptions = {}): Promise<Opportunity[]> {
    const { includeExpired = true, freshness = "all", sourceId } = options;
    const rows = sourceId
      ? this.db
          .prepare("SELECT payload_json, freshness_status, deadline, retrieved_at FROM opportunities WHERE source_id = ? ORDER BY total_score DESC, retrieved_at DESC")
          .all(sourceId)
      : this.db
          .prepare("SELECT payload_json, freshness_status, deadline, retrieved_at FROM opportunities ORDER BY total_score DESC, retrieved_at DESC")
          .all();

    const nowMs = Date.now();
    const out: Opportunity[] = [];

    for (const row of rows) {
      const opp = JSON.parse(String(row.payload_json)) as Opportunity;
      const computed = computeEffectiveFreshness(
        opp.freshnessStatus,
        opp.deadline,
        opp.retrievedAt,
        nowMs
      );
      opp.freshnessStatus = computed.freshness;
      opp.isExpired = computed.isExpired;

      if (!includeExpired && opp.isExpired) continue;
      if (freshness !== "all" && opp.freshnessStatus !== freshness) continue;
      out.push(opp);
    }

    return out;
  }

  public async getOpportunityById(id: string): Promise<Opportunity | null> {
    const row = this.db
      .prepare("SELECT payload_json FROM opportunities WHERE id = ?")
      .get(id);
    if (!row) return null;
    const opp = JSON.parse(String(row.payload_json)) as Opportunity;
    const computed = computeEffectiveFreshness(
      opp.freshnessStatus,
      opp.deadline,
      opp.retrievedAt,
      Date.now()
    );
    opp.freshnessStatus = computed.freshness;
    opp.isExpired = computed.isExpired;
    return opp;
  }

  public async upsertOpportunities(items: Opportunity[]): Promise<UpsertOpportunityOutcome> {
    let inserted = 0;
    let updated = 0;
    let duplicatesSkipped = 0;

    const findStmt = this.db.prepare(
      `SELECT id, content_fingerprint FROM opportunities
       WHERE id = ? OR (canonical_key IS NOT NULL AND canonical_key = ?)
          OR (original_source_url IS NOT NULL AND original_source_url = ?)`
    );

    const insertStmt = this.db.prepare(`
      INSERT INTO opportunities (
        id, canonical_key, original_source_url, content_fingerprint, source_id,
        title, organization, category, geography, remote_availability,
        published_at, deadline, retrieved_at, last_verified_at,
        freshness_status, is_expired, is_sample_data, total_score, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const updateStmt = this.db.prepare(`
      UPDATE opportunities SET
        canonical_key = ?,
        original_source_url = ?,
        content_fingerprint = ?,
        source_id = ?,
        title = ?,
        organization = ?,
        category = ?,
        geography = ?,
        remote_availability = ?,
        published_at = ?,
        deadline = ?,
        retrieved_at = ?,
        last_verified_at = ?,
        freshness_status = ?,
        is_expired = ?,
        is_sample_data = ?,
        total_score = ?,
        payload_json = ?
      WHERE id = ?
    `);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const item of items) {
        const canonicalKey = item.canonicalKey ?? item.id;
        const sourceUrl = item.originalSourceUrl ?? item.evidence.supportingSources[0]?.url ?? null;
        const fingerprint = item.contentFingerprint ?? null;
        const existing = findStmt.get(item.id, canonicalKey, sourceUrl);

        if (existing) {
          const existingId = String(existing.id);
          const existingFp = existing.content_fingerprint ? String(existing.content_fingerprint) : null;
          if (fingerprint && existingFp === fingerprint) {
            // Update verification timestamp while counting as duplicate content skipped
            const refreshed: Opportunity = {
              ...item,
              id: existingId,
              lastVerifiedAt: item.lastVerifiedAt ?? new Date().toISOString(),
            };
            updateStmt.run(
              canonicalKey,
              sourceUrl,
              fingerprint,
              refreshed.sourceId ?? null,
              refreshed.title,
              refreshed.organization ?? null,
              refreshed.category,
              refreshed.geography,
              refreshed.remoteAvailability ?? "unknown",
              refreshed.publishedAt ?? null,
              refreshed.deadline ?? null,
              refreshed.retrievedAt ?? new Date().toISOString(),
              refreshed.lastVerifiedAt ?? new Date().toISOString(),
              refreshed.freshnessStatus ?? "live",
              refreshed.isExpired ? 1 : 0,
              refreshed.isSampleData ? 1 : 0,
              refreshed.scores.totalOpportunityScore,
              JSON.stringify(refreshed),
              existingId
            );
            duplicatesSkipped++;
          } else {
            const refreshed: Opportunity = { ...item, id: existingId };
            updateStmt.run(
              canonicalKey,
              sourceUrl,
              fingerprint,
              refreshed.sourceId ?? null,
              refreshed.title,
              refreshed.organization ?? null,
              refreshed.category,
              refreshed.geography,
              refreshed.remoteAvailability ?? "unknown",
              refreshed.publishedAt ?? null,
              refreshed.deadline ?? null,
              refreshed.retrievedAt ?? new Date().toISOString(),
              refreshed.lastVerifiedAt ?? new Date().toISOString(),
              refreshed.freshnessStatus ?? "live",
              refreshed.isExpired ? 1 : 0,
              refreshed.isSampleData ? 1 : 0,
              refreshed.scores.totalOpportunityScore,
              JSON.stringify(refreshed),
              existingId
            );
            updated++;
          }
        } else {
          insertStmt.run(
            item.id,
            canonicalKey,
            sourceUrl,
            fingerprint,
            item.sourceId ?? null,
            item.title,
            item.organization ?? null,
            item.category,
            item.geography,
            item.remoteAvailability ?? "unknown",
            item.publishedAt ?? null,
            item.deadline ?? null,
            item.retrievedAt ?? new Date().toISOString(),
            item.lastVerifiedAt ?? new Date().toISOString(),
            item.freshnessStatus ?? "live",
            item.isExpired ? 1 : 0,
            item.isSampleData ? 1 : 0,
            item.scores.totalOpportunityScore,
            JSON.stringify(item)
          );
          inserted++;
        }
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    return { inserted, updated, duplicatesSkipped };
  }

  public async markExpiredOpportunities(nowIso = new Date().toISOString()): Promise<number> {
    const rows = this.db
      .prepare("SELECT id, deadline, payload_json FROM opportunities WHERE deadline IS NOT NULL AND is_expired = 0")
      .all();

    const nowMs = Date.parse(nowIso);
    const updateStmt = this.db.prepare(
      "UPDATE opportunities SET is_expired = 1, freshness_status = 'expired', payload_json = ? WHERE id = ?"
    );

    let expiredCount = 0;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) {
        const deadlineStr = String(row.deadline);
        const deadlineMs = Date.parse(deadlineStr);
        if (!Number.isNaN(deadlineMs) && deadlineMs < nowMs) {
          const opp = JSON.parse(String(row.payload_json)) as Opportunity;
          opp.isExpired = true;
          opp.freshnessStatus = "expired";
          updateStmt.run(JSON.stringify(opp), String(row.id));
          expiredCount++;
        }
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return expiredCount;
  }

  public async getSignals(
    options: { freshness?: DataFreshness | "all"; sourceId?: string } = {}
  ): Promise<IntelligenceSignal[]> {
    const { freshness = "all", sourceId } = options;
    const rows = sourceId
      ? this.db
          .prepare("SELECT payload_json FROM signals WHERE source_id = ? ORDER BY published_at DESC, retrieved_at DESC")
          .all(sourceId)
      : this.db
          .prepare("SELECT payload_json FROM signals ORDER BY published_at DESC, retrieved_at DESC")
          .all();

    const nowMs = Date.now();
    const out: IntelligenceSignal[] = [];

    for (const row of rows) {
      const sig = JSON.parse(String(row.payload_json)) as IntelligenceSignal;
      const computed = computeEffectiveFreshness(
        sig.freshnessStatus,
        null,
        sig.retrievedAt,
        nowMs
      );
      sig.freshnessStatus = computed.freshness;
      if (freshness !== "all" && sig.freshnessStatus !== freshness) continue;
      out.push(sig);
    }

    return out;
  }

  public async upsertSignals(items: IntelligenceSignal[]): Promise<UpsertSignalOutcome> {
    let inserted = 0;
    let updated = 0;
    let duplicatesSkipped = 0;

    const findStmt = this.db.prepare(
      "SELECT id, payload_json FROM signals WHERE id = ? OR source_url = ?"
    );

    const insertStmt = this.db.prepare(`
      INSERT INTO signals (
        id, canonical_key, source_id, source_url, domain,
        published_at, retrieved_at, freshness_status, evidence_quality, is_sample_data, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const updateStmt = this.db.prepare(`
      UPDATE signals SET
        source_id = ?,
        domain = ?,
        published_at = ?,
        retrieved_at = ?,
        freshness_status = ?,
        evidence_quality = ?,
        is_sample_data = ?,
        payload_json = ?
      WHERE id = ?
    `);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const sig of items) {
        const existing = findStmt.get(sig.id, sig.sourceUrl);
        if (existing) {
          const prev = JSON.parse(String(existing.payload_json)) as IntelligenceSignal;
          const existingId = String(existing.id);
          if (prev.title === sig.title && prev.summary === sig.summary) {
            duplicatesSkipped++;
          } else {
            const merged: IntelligenceSignal = { ...sig, id: existingId };
            updateStmt.run(
              merged.sourceId ?? null,
              merged.domain,
              merged.publishedAt,
              merged.retrievedAt,
              merged.freshnessStatus ?? "live",
              merged.evidenceQuality,
              merged.isSampleData ? 1 : 0,
              JSON.stringify(merged),
              existingId
            );
            updated++;
          }
        } else {
          insertStmt.run(
            sig.id,
            sig.id,
            sig.sourceId ?? null,
            sig.sourceUrl,
            sig.domain,
            sig.publishedAt,
            sig.retrievedAt,
            sig.freshnessStatus ?? "live",
            sig.evidenceQuality,
            sig.isSampleData ? 1 : 0,
            JSON.stringify(sig)
          );
          inserted++;
        }
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    return { inserted, updated, duplicatesSkipped };
  }

  public async getSourceHealth(): Promise<SourceHealthRecord[]> {
    const rows = this.db
      .prepare("SELECT payload_json FROM source_health ORDER BY source_id ASC")
      .all();
    return rows.map((r) => JSON.parse(String(r.payload_json)) as SourceHealthRecord);
  }

  public async upsertSourceHealth(record: SourceHealthRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO source_health (source_id, payload_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(source_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
      )
      .run(record.sourceId, JSON.stringify(record), new Date().toISOString());
  }

  public async recordIngestionRun(run: IngestionRunSummary): Promise<void> {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO ingestion_runs (run_id, started_at, completed_at, payload_json)
         VALUES (?, ?, ?, ?)`
      )
      .run(run.runId, run.startedAt, run.completedAt, JSON.stringify(run));
  }

  public async getIngestionHistory(limit = 20): Promise<IngestionRunSummary[]> {
    const rows = this.db
      .prepare("SELECT payload_json FROM ingestion_runs ORDER BY started_at DESC LIMIT ?")
      .all(limit);
    return rows.map((r) => JSON.parse(String(r.payload_json)) as IngestionRunSummary);
  }

  public async getSavedOpportunities(): Promise<UserOpportunityRecord[]> {
    const rows = this.db
      .prepare("SELECT payload_json FROM saved_opportunities ORDER BY updated_at DESC")
      .all();
    return rows.map((r) => JSON.parse(String(r.payload_json)) as UserOpportunityRecord);
  }

  public async upsertSavedOpportunity(record: UserOpportunityRecord): Promise<UserOpportunityRecord> {
    this.db
      .prepare(
        `INSERT INTO saved_opportunities (id, opportunity_id, status, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(opportunity_id) DO UPDATE SET
           status = excluded.status,
           updated_at = excluded.updated_at,
           payload_json = excluded.payload_json`
      )
      .run(
        record.id,
        record.opportunityId,
        record.status,
        record.updatedAt,
        JSON.stringify(record)
      );
    return record;
  }

  public async getUserProfile(): Promise<UserProfile | null> {
    const row = this.db
      .prepare("SELECT payload_json FROM user_profiles ORDER BY updated_at DESC LIMIT 1")
      .get();
    if (!row) return null;
    return JSON.parse(String(row.payload_json)) as UserProfile;
  }

  public async saveUserProfile(profile: UserProfile): Promise<UserProfile> {
    this.db
      .prepare(
        `INSERT INTO user_profiles (id, updated_at, payload_json)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, payload_json = excluded.payload_json`
      )
      .run(profile.id, new Date().toISOString(), JSON.stringify(profile));
    return profile;
  }

  public async getChunks(
    options: { docKind?: "opportunity" | "signal"; includeExpired?: boolean; embeddingModel?: string } = {}
  ): Promise<DocumentChunk[]> {
    const { docKind, includeExpired = true, embeddingModel } = options;
    let sql = "SELECT payload_json FROM document_chunks";
    const params: Array<string | number> = [];
    const clauses: string[] = [];

    if (docKind) {
      clauses.push("doc_kind = ?");
      params.push(docKind);
    }
    if (!includeExpired) {
      clauses.push("is_expired = 0");
    }
    if (embeddingModel) {
      clauses.push("embedding_model = ?");
      params.push(embeddingModel);
    }
    if (clauses.length > 0) {
      sql += ` WHERE ${clauses.join(" AND ")}`;
    }

    const rows = this.db.prepare(sql).all(...params);
    return rows.map((r) => JSON.parse(String(r.payload_json)) as DocumentChunk);
  }

  public async upsertChunks(chunks: DocumentChunk[]): Promise<number> {
    if (chunks.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO document_chunks (
        chunk_id, doc_id, doc_kind, section, content_hash,
        is_expired, embedding_model, updated_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(chunk_id) DO UPDATE SET
        content_hash = excluded.content_hash,
        is_expired = excluded.is_expired,
        embedding_model = excluded.embedding_model,
        updated_at = excluded.updated_at,
        payload_json = excluded.payload_json
    `);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const chunk of chunks) {
        stmt.run(
          chunk.chunkId,
          chunk.docId,
          chunk.docKind,
          chunk.section,
          chunk.contentHash,
          chunk.metadata.isExpired ? 1 : 0,
          chunk.embeddingModel ?? null,
          chunk.updatedAt,
          JSON.stringify(chunk)
        );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return chunks.length;
  }

  public async getCachedEmbedding(modelId: string, contentHash: string): Promise<number[] | null> {
    const cacheKey = `${modelId}::${contentHash}`;
    const row = this.db
      .prepare("SELECT vector_json FROM embedding_cache WHERE cache_key = ?")
      .get(cacheKey);
    if (!row) return null;
    return JSON.parse(String(row.vector_json)) as number[];
  }

  public async setCachedEmbedding(
    modelId: string,
    contentHash: string,
    vector: number[]
  ): Promise<void> {
    const cacheKey = `${modelId}::${contentHash}`;
    this.db
      .prepare(
        `INSERT OR REPLACE INTO embedding_cache (cache_key, model_id, content_hash, vector_json, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(cacheKey, modelId, contentHash, JSON.stringify(vector), new Date().toISOString());
  }

  public async exportEmbeddingCache(limit = 5000): Promise<EmbeddingCacheExportRecord[]> {
    const rows = this.db
      .prepare("SELECT model_id, content_hash, vector_json FROM embedding_cache LIMIT ?")
      .all(limit);
    return rows.map((r) => ({
      modelId: String(r.model_id),
      contentHash: String(r.content_hash),
      vector: JSON.parse(String(r.vector_json)) as number[],
    }));
  }

  public async upsertEmbeddingCacheBatch(records: EmbeddingCacheExportRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO embedding_cache (cache_key, model_id, content_hash, vector_json, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    const now = new Date().toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const r of records) {
        stmt.run(`${r.modelId}::${r.contentHash}`, r.modelId, r.contentHash, JSON.stringify(r.vector), now);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return records.length;
  }

  public async searchChunksByVector(
    queryVector: number[],
    options: VectorSearchOptions
  ): Promise<VectorSearchHitRecord[]> {
    if (queryVector.length !== options.embeddingDimension) {
      throw new Error(
        `Embedding space dimension mismatch: query vector has ${queryVector.length}, expected ${options.embeddingDimension}.`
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
    this.db
      .prepare(
        `INSERT OR REPLACE INTO research_history (id, user_id, workspace_id, created_at, payload_json)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(entry.id, entry.userId, entry.workspaceId, entry.createdAt, JSON.stringify(entry));
  }

  public async getResearchHistory(
    options: { userId?: string; workspaceId?: string; limit?: number } = {}
  ): Promise<ResearchHistoryEntry[]> {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (options.userId) {
      clauses.push("user_id = ?");
      params.push(options.userId);
    }
    if (options.workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(options.workspaceId);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(options.limit ?? 25);
    const rows = this.db
      .prepare(`SELECT payload_json FROM research_history ${whereSql} ORDER BY created_at DESC LIMIT ?`)
      .all(...params);
    return rows.map((r) => JSON.parse(String(r.payload_json)) as ResearchHistoryEntry);
  }

  public async upsertAgentSession(session: AgentSessionRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO agent_sessions (session_id, user_id, workspace_id, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        session.sessionId,
        session.userId,
        session.workspaceId,
        session.updatedAt,
        JSON.stringify(session)
      );
  }

  public async getAgentSession(
    sessionId: string,
    userId?: string,
    workspaceId?: string
  ): Promise<AgentSessionRecord | null> {
    const clauses = ["session_id = ?"];
    const params: string[] = [sessionId];
    if (userId) {
      clauses.push("user_id = ?");
      params.push(userId);
    }
    if (workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(workspaceId);
    }
    const row = this.db
      .prepare(`SELECT payload_json FROM agent_sessions WHERE ${clauses.join(" AND ")} LIMIT 1`)
      .get(...params);
    return row ? (JSON.parse(String(row.payload_json)) as AgentSessionRecord) : null;
  }

  public async listAgentSessions(
    options: { userId?: string; workspaceId?: string; limit?: number } = {}
  ): Promise<AgentSessionRecord[]> {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (options.userId) {
      clauses.push("user_id = ?");
      params.push(options.userId);
    }
    if (options.workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(options.workspaceId);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(options.limit ?? 20);
    const rows = this.db
      .prepare(`SELECT payload_json FROM agent_sessions ${whereSql} ORDER BY updated_at DESC LIMIT ?`)
      .all(...params);
    return rows.map((r) => JSON.parse(String(r.payload_json)) as AgentSessionRecord);
  }

  public async recordUserFeedback(feedback: UserFeedbackRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO user_feedback (id, user_id, target_id, created_at, payload_json)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(feedback.id, feedback.userId, feedback.targetId, feedback.createdAt, JSON.stringify(feedback));
  }

  public async getUserFeedback(
    options: { userId?: string; targetId?: string; limit?: number } = {}
  ): Promise<UserFeedbackRecord[]> {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (options.userId) {
      clauses.push("user_id = ?");
      params.push(options.userId);
    }
    if (options.targetId) {
      clauses.push("target_id = ?");
      params.push(options.targetId);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(options.limit ?? 50);
    const rows = this.db
      .prepare(`SELECT payload_json FROM user_feedback ${whereSql} ORDER BY created_at DESC LIMIT ?`)
      .all(...params);
    return rows.map((r) => JSON.parse(String(r.payload_json)) as UserFeedbackRecord);
  }

  public async listMemoryEntries(options: {
    userId: string;
    workspaceId?: string;
    tier?: MemoryTier;
    onlyConfirmed?: boolean;
    limit?: number;
  }): Promise<AgentMemoryEntry[]> {
    const nowIso = new Date().toISOString();
    const clauses = ["user_id = ?", "(expires_at IS NULL OR expires_at > ?)"];
    const params: Array<string | number> = [options.userId, nowIso];
    if (options.workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(options.workspaceId);
    }
    if (options.tier) {
      clauses.push("tier = ?");
      params.push(options.tier);
    }
    if (options.onlyConfirmed) {
      clauses.push("confirmed = 1");
    }
    params.push(options.limit ?? 50);
    const rows = this.db
      .prepare(
        `SELECT payload_json FROM agent_memory WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT ?`
      )
      .all(...params);
    return rows.map((r) => JSON.parse(String(r.payload_json)) as AgentMemoryEntry);
  }

  public async listAllMemoryEntries(limit = 5000): Promise<AgentMemoryEntry[]> {
    const rows = this.db
      .prepare("SELECT payload_json FROM agent_memory ORDER BY updated_at DESC LIMIT ?")
      .all(limit);
    return rows.map((r) => JSON.parse(String(r.payload_json)) as AgentMemoryEntry);
  }

  public async upsertMemoryEntry(entry: AgentMemoryEntry): Promise<AgentMemoryEntry> {
    this.db
      .prepare(
        `INSERT INTO agent_memory (
          id, user_id, workspace_id, tier, memory_key, confirmed, expires_at, updated_at, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, workspace_id, tier, memory_key) DO UPDATE SET
          confirmed = excluded.confirmed,
          expires_at = excluded.expires_at,
          updated_at = excluded.updated_at,
          payload_json = excluded.payload_json`
      )
      .run(
        entry.id,
        entry.userId,
        entry.workspaceId,
        entry.tier,
        entry.memoryKey,
        entry.confirmed ? 1 : 0,
        entry.expiresAt ?? null,
        entry.updatedAt,
        JSON.stringify(entry)
      );
    return entry;
  }

  public async deleteMemoryEntry(
    id: string,
    userId: string,
    workspaceId?: string
  ): Promise<boolean> {
    const res = workspaceId
      ? this.db
          .prepare("DELETE FROM agent_memory WHERE id = ? AND user_id = ? AND workspace_id = ?")
          .run(id, userId, workspaceId)
      : this.db.prepare("DELETE FROM agent_memory WHERE id = ? AND user_id = ?").run(id, userId);
    return Number(res.changes ?? 0) > 0;
  }

  public async listKgEntities(
    options: { entityType?: KgEntityType; query?: string; limit?: number } = {}
  ): Promise<KgEntity[]> {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (options.entityType) {
      clauses.push("entity_type = ?");
      params.push(options.entityType);
    }
    if (options.query?.trim()) {
      const q = `%${options.query.trim().toLowerCase()}%`;
      clauses.push("(LOWER(name) LIKE ? OR LOWER(normalized_key) LIKE ?)");
      params.push(q, q);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(options.limit ?? 200);
    const rows = this.db
      .prepare(`SELECT payload_json FROM kg_entities ${whereSql} ORDER BY updated_at DESC LIMIT ?`)
      .all(...params);
    return rows.map((r) => JSON.parse(String(r.payload_json)) as KgEntity);
  }

  public async upsertKgEntities(entities: KgEntity[]): Promise<number> {
    if (entities.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO kg_entities (id, normalized_key, name, entity_type, verification_status, updated_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(normalized_key) DO UPDATE SET
        name = excluded.name,
        verification_status = CASE
          WHEN kg_entities.verification_status = 'verified_evidence' THEN 'verified_evidence'
          ELSE excluded.verification_status
        END,
        updated_at = excluded.updated_at,
        payload_json = excluded.payload_json
    `);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const e of entities) {
        stmt.run(
          e.id,
          e.normalizedKey,
          e.name,
          e.entityType,
          e.verificationStatus,
          e.updatedAt,
          JSON.stringify(e)
        );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return entities.length;
  }

  public async listKgEdges(
    options: { entityId?: string; relationType?: KgRelationType; limit?: number } = {}
  ): Promise<KgEdge[]> {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (options.entityId) {
      clauses.push("(source_entity_id = ? OR target_entity_id = ?)");
      params.push(options.entityId, options.entityId);
    }
    if (options.relationType) {
      clauses.push("relation_type = ?");
      params.push(options.relationType);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(options.limit ?? 400);
    const rows = this.db
      .prepare(`SELECT payload_json FROM kg_edges ${whereSql} ORDER BY weight DESC, updated_at DESC LIMIT ?`)
      .all(...params);
    return rows.map((r) => JSON.parse(String(r.payload_json)) as KgEdge);
  }

  public async upsertKgEdges(edges: KgEdge[]): Promise<number> {
    if (edges.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO kg_edges (
        id, source_entity_id, target_entity_id, relation_type,
        verification_status, weight, updated_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        weight = MAX(kg_edges.weight, excluded.weight),
        verification_status = CASE
          WHEN kg_edges.verification_status = 'verified_evidence' THEN 'verified_evidence'
          ELSE excluded.verification_status
        END,
        updated_at = excluded.updated_at,
        payload_json = excluded.payload_json
    `);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const edge of edges) {
        stmt.run(
          edge.id,
          edge.sourceEntityId,
          edge.targetEntityId,
          edge.relationType,
          edge.verificationStatus,
          edge.weight,
          edge.updatedAt,
          JSON.stringify(edge)
        );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return edges.length;
  }

  public async queryKgSubgraph(options: KgSubgraphQueryOptions): Promise<KgSubgraphResult> {
    const maxHops = Math.min(3, Math.max(1, options.maxHops ?? 2));
    const maxNodes = Math.max(10, options.maxNodes ?? 150);
    const maxEdges = Math.max(10, options.maxEdges ?? 250);

    const totalEntities = Number(
      (this.db.prepare("SELECT COUNT(*) as cnt FROM kg_entities").get() as { cnt?: number })?.cnt ?? 0
    );
    const totalEdges = Number(
      (this.db.prepare("SELECT COUNT(*) as cnt FROM kg_edges").get() as { cnt?: number })?.cnt ?? 0
    );

    const seedSet = new Set<string>(options.seedEntityIds ?? []);
    const terms = (options.queryTerms ?? [])
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 2);

    if (seedSet.size === 0) {
      const clauses: string[] = [];
      const params: Array<string | number> = [];
      if (options.entityType) {
        clauses.push("entity_type = ?");
        params.push(options.entityType);
      }
      if (terms.length > 0) {
        const termOrs = terms.slice(0, 8).map(() => "(LOWER(name) LIKE ? OR LOWER(normalized_key) LIKE ? OR LOWER(payload_json) LIKE ?)");
        clauses.push(`(${termOrs.join(" OR ")})`);
        for (const t of terms.slice(0, 8)) {
          const pat = `%${t}%`;
          params.push(pat, pat, pat);
        }
      }
      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      params.push(terms.length > 0 ? 24 : 8);
      const seedRows = this.db
        .prepare(`SELECT id FROM kg_entities ${whereSql} ORDER BY updated_at DESC LIMIT ?`)
        .all(...params);
      for (const r of seedRows) seedSet.add(String(r.id));
    }

    const visitedNodes = new Set<string>(seedSet);
    let frontier = Array.from(seedSet);
    const edgeMap = new Map<string, KgEdge>();

    for (let hop = 0; hop < maxHops && frontier.length > 0 && edgeMap.size < maxEdges; hop++) {
      const batch = frontier.slice(0, 40);
      const placeholders = batch.map(() => "?").join(", ");
      const verifiedClause = options.verifiedOnly ? "AND verification_status = 'verified_evidence'" : "";
      const edgeRows = this.db
        .prepare(
          `SELECT payload_json FROM kg_edges
           WHERE (source_entity_id IN (${placeholders}) OR target_entity_id IN (${placeholders}))
             ${verifiedClause}
           ORDER BY weight DESC, updated_at DESC
           LIMIT ?`
        )
        .all(...batch, ...batch, Math.max(20, maxEdges - edgeMap.size));

      const nextFrontier = new Set<string>();
      for (const row of edgeRows) {
        const edge = JSON.parse(String(row.payload_json)) as KgEdge;
        if (!edgeMap.has(edge.id)) {
          edgeMap.set(edge.id, edge);
          if (!visitedNodes.has(edge.sourceEntityId) && visitedNodes.size < maxNodes) {
            visitedNodes.add(edge.sourceEntityId);
            nextFrontier.add(edge.sourceEntityId);
          }
          if (!visitedNodes.has(edge.targetEntityId) && visitedNodes.size < maxNodes) {
            visitedNodes.add(edge.targetEntityId);
            nextFrontier.add(edge.targetEntityId);
          }
        }
      }
      frontier = Array.from(nextFrontier);
    }

    const nodeIds = Array.from(visitedNodes).slice(0, maxNodes);
    const entities: KgEntity[] = [];
    const degreeByEntity: Record<string, number> = {};
    if (nodeIds.length > 0) {
      const ph = nodeIds.map(() => "?").join(", ");
      const entRows = this.db
        .prepare(`SELECT payload_json FROM kg_entities WHERE id IN (${ph})`)
        .all(...nodeIds);
      for (const r of entRows) {
        entities.push(JSON.parse(String(r.payload_json)) as KgEntity);
      }
      const degStmt = this.db.prepare(
        "SELECT COUNT(*) as cnt FROM kg_edges WHERE source_entity_id = ? OR target_entity_id = ?"
      );
      for (const id of nodeIds) {
        degreeByEntity[id] = Number((degStmt.get(id, id) as { cnt?: number })?.cnt ?? 0);
      }
    }

    return {
      entities,
      edges: Array.from(edgeMap.values()).slice(0, maxEdges),
      totalEntities,
      totalEdges,
      seedEntityIds: Array.from(seedSet),
      degreeByEntity,
    };
  }

  public async getStats(): Promise<StorageStats> {
    const opps = await this.getOpportunities({ includeExpired: true });
    const sigs = await this.getSignals();
    const runs = await this.getIngestionHistory(20);
    const lastSuccessRun = runs.find((r) => r.sourcesSucceeded > 0) ?? null;

    const totalRunsRow = this.db
      .prepare("SELECT COUNT(*) as cnt FROM ingestion_runs")
      .get();

    return {
      backend: "sqlite",
      location: this.location,
      totalOpportunities: opps.length,
      liveOpportunities: opps.filter((o) => o.freshnessStatus === "live").length,
      cachedOpportunities: opps.filter((o) => o.freshnessStatus === "cached").length,
      expiredOpportunities: opps.filter((o) => o.freshnessStatus === "expired" || o.isExpired).length,
      totalSignals: sigs.length,
      liveSignals: sigs.filter((s) => s.freshnessStatus === "live" || s.freshnessStatus === "cached").length,
      lastSuccessfulSyncAt: lastSuccessRun?.completedAt ?? null,
      totalIngestionRuns: Number(totalRunsRow?.cnt ?? 0),
    };
  }

  public async close(): Promise<void> {
    this.db.close();
  }
}
