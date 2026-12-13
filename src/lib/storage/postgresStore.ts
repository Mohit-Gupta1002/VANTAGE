import { Pool, type QueryResult, type QueryResultRow } from "pg";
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
import { POSTGRES_MIGRATIONS } from "./migrations";
import {
  formatPgVectorLiteral,
  resolveEmbeddingSpace,
} from "./pgvector";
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

export interface PgClientLike {
  query<R extends QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<Pick<QueryResult<R>, "rows" | "rowCount">>;
  release?(): void;
}

export interface PgPoolLike {
  query<R extends QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<Pick<QueryResult<R>, "rows" | "rowCount">>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
}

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
    if (!Number.isNaN(retrievedMs) && (nowMs - retrievedMs) / 3_600_000 > DEFAULT_STALE_HOURS) {
      return { freshness: "cached", isExpired: false };
    }
  }
  return { freshness: storedFreshness ?? "live", isExpired: false };
}

function parseJsonPayload<T>(raw: unknown): T {
  if (typeof raw === "string") {
    return JSON.parse(raw) as T;
  }
  return raw as T;
}

export class PostgresIntelligenceStore implements IntelligenceStore {
  public readonly backend = "postgres" as const;
  public readonly location: string;
  private readonly pool: PgPoolLike;
  private initPromise: Promise<void> | null = null;

  constructor(connectionStringOrPool: string | PgPoolLike, label?: string) {
    if (typeof connectionStringOrPool === "string") {
      this.location = label ?? connectionStringOrPool.replace(/:[^:@/]+@/, ":[REDACTED]@");
      this.pool = new Pool({
        connectionString: connectionStringOrPool,
        max: Math.max(2, Number(process.env.VANTAGE_PG_POOL_MAX ?? 10)),
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
      });
    } else {
      this.location = label ?? "postgres-injected-pool";
      this.pool = connectionStringOrPool;
    }
  }

  public async ensureInitialized(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.applyMigrations();
    }
    await this.initPromise;
  }

  private async withTransaction<T>(fn: (client: PgClientLike) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const out = await fn(client);
      await client.query("COMMIT");
      return out;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback error after primary failure
      }
      throw err;
    } finally {
      client.release?.();
    }
  }

  public async applyMigrations(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    const existing = await this.pool.query<{ version: number }>(
      "SELECT version FROM schema_migrations ORDER BY version ASC"
    );
    const appliedSet = new Set(existing.rows.map((r) => Number(r.version)));

    for (const mig of POSTGRES_MIGRATIONS) {
      if (appliedSet.has(mig.version)) continue;
      await this.withTransaction(async (client) => {
        await client.query(mig.sql);
        await client.query(
          "INSERT INTO schema_migrations (version, name) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING",
          [mig.version, mig.name]
        );
      });
    }
  }

  public async getAppliedMigrationVersions(): Promise<number[]> {
    await this.ensureInitialized();
    const res = await this.pool.query<{ version: number }>(
      "SELECT version FROM schema_migrations ORDER BY version ASC"
    );
    return res.rows.map((r) => Number(r.version));
  }

  public async getOpportunities(options: OpportunityQueryOptions = {}): Promise<Opportunity[]> {
    await this.ensureInitialized();
    const { includeExpired = true, freshness = "all", sourceId } = options;
    const res = sourceId
      ? await this.pool.query<{ payload_json: unknown }>(
          "SELECT payload_json FROM opportunities WHERE source_id = $1 ORDER BY total_score DESC, retrieved_at DESC",
          [sourceId]
        )
      : await this.pool.query<{ payload_json: unknown }>(
          "SELECT payload_json FROM opportunities ORDER BY total_score DESC, retrieved_at DESC"
        );

    const nowMs = Date.now();
    const out: Opportunity[] = [];
    for (const row of res.rows) {
      const opp = parseJsonPayload<Opportunity>(row.payload_json);
      const computed = computeEffectiveFreshness(opp.freshnessStatus, opp.deadline, opp.retrievedAt, nowMs);
      opp.freshnessStatus = computed.freshness;
      opp.isExpired = computed.isExpired;
      if (!includeExpired && opp.isExpired) continue;
      if (freshness !== "all" && opp.freshnessStatus !== freshness) continue;
      out.push(opp);
    }
    return out;
  }

  public async getOpportunityById(id: string): Promise<Opportunity | null> {
    await this.ensureInitialized();
    const res = await this.pool.query<{ payload_json: unknown }>(
      "SELECT payload_json FROM opportunities WHERE id = $1 LIMIT 1",
      [id]
    );
    if (res.rows.length === 0) return null;
    const opp = parseJsonPayload<Opportunity>(res.rows[0].payload_json);
    const computed = computeEffectiveFreshness(opp.freshnessStatus, opp.deadline, opp.retrievedAt, Date.now());
    opp.freshnessStatus = computed.freshness;
    opp.isExpired = computed.isExpired;
    return opp;
  }

  public async upsertOpportunities(items: Opportunity[]): Promise<UpsertOpportunityOutcome> {
    await this.ensureInitialized();
    let inserted = 0;
    let updated = 0;
    let duplicatesSkipped = 0;
    if (items.length === 0) return { inserted, updated, duplicatesSkipped };

    await this.withTransaction(async (client) => {
      for (const item of items) {
        const canonical = item.canonicalKey ?? null;
        const url = item.originalSourceUrl ?? item.evidence.supportingSources[0]?.url ?? null;
        const fp = item.contentFingerprint ?? null;

        const existing = await client.query<{ id: string; content_fingerprint: string | null }>(
          `SELECT id, content_fingerprint FROM opportunities
           WHERE id = $1 OR ($2::text IS NOT NULL AND canonical_key = $2)
              OR ($3::text IS NOT NULL AND original_source_url = $3)
           LIMIT 1`,
          [item.id, canonical, url]
        );

        const serialized = JSON.stringify(item);
        const nowIso = new Date().toISOString();

        if (existing.rows.length === 0) {
          await client.query(
            `INSERT INTO opportunities (
              id, canonical_key, original_source_url, content_fingerprint, source_id,
              title, organization, category, geography, remote_availability,
              published_at, deadline, retrieved_at, last_verified_at,
              freshness_status, is_expired, is_sample_data, total_score, payload_json
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb)`,
            [
              item.id,
              canonical,
              url,
              fp,
              item.sourceId ?? null,
              item.title,
              item.organization ?? null,
              item.category,
              item.geography,
              item.remoteAvailability ?? "unknown",
              item.publishedAt ?? null,
              item.deadline ?? null,
              item.retrievedAt ?? nowIso,
              item.lastVerifiedAt ?? nowIso,
              item.freshnessStatus ?? (item.isSampleData ? "demo" : "live"),
              Boolean(item.isExpired),
              Boolean(item.isSampleData),
              item.scores.totalOpportunityScore,
              serialized,
            ]
          );
          inserted += 1;
        } else {
          const prev = existing.rows[0];
          const preserveId = prev.id;
          const itemWithPreservedId: Opportunity =
            preserveId !== item.id ? { ...item, id: preserveId } : item;

          if (fp && prev.content_fingerprint === fp) {
            await client.query(
              "UPDATE opportunities SET last_verified_at = $1, freshness_status = $2, is_expired = $3 WHERE id = $4",
              [
                item.lastVerifiedAt ?? nowIso,
                item.freshnessStatus ?? "live",
                Boolean(item.isExpired),
                preserveId,
              ]
            );
            duplicatesSkipped += 1;
          } else {
            await client.query(
              `UPDATE opportunities SET
                canonical_key = $1, original_source_url = $2, content_fingerprint = $3,
                source_id = $4, title = $5, organization = $6, category = $7, geography = $8,
                remote_availability = $9, published_at = $10, deadline = $11, retrieved_at = $12,
                last_verified_at = $13, freshness_status = $14, is_expired = $15,
                is_sample_data = $16, total_score = $17, payload_json = $18::jsonb
               WHERE id = $19`,
              [
                canonical,
                url,
                fp,
                item.sourceId ?? null,
                item.title,
                item.organization ?? null,
                item.category,
                item.geography,
                item.remoteAvailability ?? "unknown",
                item.publishedAt ?? null,
                item.deadline ?? null,
                item.retrievedAt ?? nowIso,
                item.lastVerifiedAt ?? nowIso,
                item.freshnessStatus ?? (item.isSampleData ? "demo" : "live"),
                Boolean(item.isExpired),
                Boolean(item.isSampleData),
                item.scores.totalOpportunityScore,
                JSON.stringify(itemWithPreservedId),
                preserveId,
              ]
            );
            updated += 1;
          }
        }
      }
    });

    return { inserted, updated, duplicatesSkipped };
  }

  public async markExpiredOpportunities(nowIso = new Date().toISOString()): Promise<number> {
    await this.ensureInitialized();
    const res = await this.pool.query<{ id: string }>(
      `UPDATE opportunities
       SET is_expired = TRUE, freshness_status = 'expired',
           payload_json = payload_json || '{"isExpired": true, "freshnessStatus": "expired"}'::jsonb
       WHERE deadline IS NOT NULL AND deadline < $1 AND is_expired = FALSE
       RETURNING id`,
      [nowIso.slice(0, 10)]
    );
    return res.rows.length;
  }

  public async getSignals(
    options: { freshness?: DataFreshness | "all"; sourceId?: string } = {}
  ): Promise<IntelligenceSignal[]> {
    await this.ensureInitialized();
    const { freshness = "all", sourceId } = options;
    const res = sourceId
      ? await this.pool.query<{ payload_json: unknown }>(
          "SELECT payload_json FROM signals WHERE source_id = $1 ORDER BY published_at DESC, evidence_quality DESC",
          [sourceId]
        )
      : await this.pool.query<{ payload_json: unknown }>(
          "SELECT payload_json FROM signals ORDER BY published_at DESC, evidence_quality DESC"
        );

    const nowMs = Date.now();
    const out: IntelligenceSignal[] = [];
    for (const row of res.rows) {
      const sig = parseJsonPayload<IntelligenceSignal>(row.payload_json);
      const computed = computeEffectiveFreshness(sig.freshnessStatus, undefined, sig.retrievedAt, nowMs);
      sig.freshnessStatus = computed.freshness;
      if (freshness !== "all" && sig.freshnessStatus !== freshness) continue;
      out.push(sig);
    }
    return out;
  }

  public async upsertSignals(items: IntelligenceSignal[]): Promise<UpsertSignalOutcome> {
    await this.ensureInitialized();
    let inserted = 0;
    const updated = 0;
    let duplicatesSkipped = 0;
    if (items.length === 0) return { inserted, updated, duplicatesSkipped };

    await this.withTransaction(async (client) => {
      for (const sig of items) {
        const canonical = sig.sourceUrl || sig.id;
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM signals
           WHERE id = $1 OR ($2::text IS NOT NULL AND canonical_key = $2) OR source_url = $3
           LIMIT 1`,
          [sig.id, canonical, sig.sourceUrl]
        );
        const nowIso = new Date().toISOString();
        if (existing.rows.length === 0) {
          await client.query(
            `INSERT INTO signals (
              id, canonical_key, source_id, source_url, domain, published_at,
              retrieved_at, freshness_status, evidence_quality, is_sample_data, payload_json
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
            [
              sig.id,
              canonical,
              sig.sourceId ?? null,
              sig.sourceUrl,
              sig.domain,
              sig.publishedAt,
              sig.retrievedAt ?? nowIso,
              sig.freshnessStatus ?? (sig.isSampleData ? "demo" : "live"),
              sig.evidenceQuality ?? 50,
              Boolean(sig.isSampleData),
              JSON.stringify(sig),
            ]
          );
          inserted += 1;
        } else {
          await client.query(
            "UPDATE signals SET retrieved_at = $1, freshness_status = $2, evidence_quality = $3, payload_json = $4::jsonb WHERE id = $5",
            [
              sig.retrievedAt ?? nowIso,
              sig.freshnessStatus ?? "live",
              sig.evidenceQuality ?? 50,
              JSON.stringify({ ...sig, id: existing.rows[0].id }),
              existing.rows[0].id,
            ]
          );
          duplicatesSkipped += 1;
        }
      }
    });
    return { inserted, updated, duplicatesSkipped };
  }

  public async getSourceHealth(): Promise<SourceHealthRecord[]> {
    await this.ensureInitialized();
    const res = await this.pool.query<{ payload_json: unknown }>(
      "SELECT payload_json FROM source_health ORDER BY source_id ASC"
    );
    return res.rows.map((r) => parseJsonPayload<SourceHealthRecord>(r.payload_json));
  }

  public async upsertSourceHealth(record: SourceHealthRecord): Promise<void> {
    await this.ensureInitialized();
    await this.pool.query(
      `INSERT INTO source_health (source_id, payload_json, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (source_id) DO UPDATE SET payload_json = EXCLUDED.payload_json, updated_at = NOW()`,
      [record.sourceId, JSON.stringify(record)]
    );
  }

  public async recordIngestionRun(run: IngestionRunSummary): Promise<void> {
    await this.ensureInitialized();
    await this.pool.query(
      `INSERT INTO ingestion_runs (run_id, started_at, completed_at, payload_json)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (run_id) DO UPDATE SET completed_at = EXCLUDED.completed_at, payload_json = EXCLUDED.payload_json`,
      [run.runId, run.startedAt, run.completedAt, JSON.stringify(run)]
    );
  }

  public async getIngestionHistory(limit = 20): Promise<IngestionRunSummary[]> {
    await this.ensureInitialized();
    const res = await this.pool.query<{ payload_json: unknown }>(
      "SELECT payload_json FROM ingestion_runs ORDER BY completed_at DESC LIMIT $1",
      [limit]
    );
    return res.rows.map((r) => parseJsonPayload<IngestionRunSummary>(r.payload_json));
  }

  public async getSavedOpportunities(): Promise<UserOpportunityRecord[]> {
    await this.ensureInitialized();
    const res = await this.pool.query<{ payload_json: unknown }>(
      "SELECT payload_json FROM saved_opportunities ORDER BY updated_at DESC"
    );
    return res.rows.map((r) => parseJsonPayload<UserOpportunityRecord>(r.payload_json));
  }

  public async upsertSavedOpportunity(record: UserOpportunityRecord): Promise<UserOpportunityRecord> {
    await this.ensureInitialized();
    await this.pool.query(
      `INSERT INTO saved_opportunities (id, opportunity_id, status, updated_at, payload_json)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (opportunity_id) DO UPDATE SET
         status = EXCLUDED.status,
         updated_at = EXCLUDED.updated_at,
         payload_json = EXCLUDED.payload_json`,
      [record.id, record.opportunityId, record.status, record.updatedAt, JSON.stringify(record)]
    );
    return record;
  }

  public async getUserProfile(): Promise<UserProfile | null> {
    await this.ensureInitialized();
    const res = await this.pool.query<{ payload_json: unknown }>(
      "SELECT payload_json FROM user_profiles ORDER BY updated_at DESC LIMIT 1"
    );
    if (res.rows.length === 0) return null;
    return parseJsonPayload<UserProfile>(res.rows[0].payload_json);
  }

  public async saveUserProfile(profile: UserProfile): Promise<UserProfile> {
    await this.ensureInitialized();
    await this.pool.query(
      `INSERT INTO user_profiles (id, updated_at, payload_json)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (id) DO UPDATE SET updated_at = EXCLUDED.updated_at, payload_json = EXCLUDED.payload_json`,
      [profile.id, new Date().toISOString(), JSON.stringify(profile)]
    );
    return profile;
  }

  public async getChunks(
    options: { docKind?: "opportunity" | "signal"; includeExpired?: boolean; embeddingModel?: string } = {}
  ): Promise<DocumentChunk[]> {
    await this.ensureInitialized();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (options.docKind) {
      params.push(options.docKind);
      clauses.push(`doc_kind = $${params.length}`);
    }
    if (!options.includeExpired) {
      clauses.push("is_expired = FALSE");
    }
    if (options.embeddingModel) {
      params.push(options.embeddingModel);
      clauses.push(`embedding_model = $${params.length}`);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await this.pool.query<{ payload_json: unknown }>(
      `SELECT payload_json FROM document_chunks ${whereSql}`,
      params
    );
    return res.rows.map((r) => parseJsonPayload<DocumentChunk>(r.payload_json));
  }

  public async upsertChunks(chunks: DocumentChunk[]): Promise<number> {
    await this.ensureInitialized();
    if (chunks.length === 0) return 0;

    await this.withTransaction(async (client) => {
      for (const chunk of chunks) {
        const embModel = chunk.embeddingModel ?? null;
        const vec = chunk.embedding;
        const space = embModel && vec ? resolveEmbeddingSpace(embModel, vec.length) : null;
        const hashVecLiteral =
          space?.spaceId === "local_semantic_hash_256" && vec
            ? formatPgVectorLiteral(vec, 256)
            : null;
        const neuralVecLiteral =
          space?.spaceId === "gemini_neural_768" && vec
            ? formatPgVectorLiteral(vec, 768)
            : null;

        const cleanChunk: DocumentChunk = {
          ...chunk,
          embeddingSpace: space?.spaceId ?? chunk.embeddingSpace,
          embeddingDimension: vec?.length ?? chunk.embeddingDimension,
        };

        await client.query(
          `INSERT INTO document_chunks (
            chunk_id, doc_id, doc_kind, section, content_hash, is_expired,
            domains, category, geography, freshness_status,
            embedding_model, embedding_space, embedding_dimension,
            embedding_hash_256, embedding_neural_768, updated_at, payload_json
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,
            $14::vector,$15::vector,$16,$17::jsonb
          )
          ON CONFLICT (chunk_id) DO UPDATE SET
            content_hash = EXCLUDED.content_hash,
            is_expired = EXCLUDED.is_expired,
            domains = EXCLUDED.domains,
            category = EXCLUDED.category,
            geography = EXCLUDED.geography,
            freshness_status = EXCLUDED.freshness_status,
            embedding_model = EXCLUDED.embedding_model,
            embedding_space = EXCLUDED.embedding_space,
            embedding_dimension = EXCLUDED.embedding_dimension,
            embedding_hash_256 = COALESCE(EXCLUDED.embedding_hash_256, document_chunks.embedding_hash_256),
            embedding_neural_768 = COALESCE(EXCLUDED.embedding_neural_768, document_chunks.embedding_neural_768),
            updated_at = EXCLUDED.updated_at,
            payload_json = EXCLUDED.payload_json`,
          [
            cleanChunk.chunkId,
            cleanChunk.docId,
            cleanChunk.docKind,
            cleanChunk.section,
            cleanChunk.contentHash,
            Boolean(cleanChunk.metadata.isExpired),
            cleanChunk.metadata.domains,
            cleanChunk.metadata.category,
            cleanChunk.metadata.geography,
            cleanChunk.metadata.freshnessStatus,
            embModel,
            cleanChunk.embeddingSpace ?? null,
            cleanChunk.embeddingDimension ?? null,
            hashVecLiteral,
            neuralVecLiteral,
            cleanChunk.updatedAt,
            JSON.stringify(cleanChunk),
          ]
        );
      }
    });
    return chunks.length;
  }

  public async getCachedEmbedding(modelId: string, contentHash: string): Promise<number[] | null> {
    await this.ensureInitialized();
    const cacheKey = `${modelId}::${contentHash}`;
    const res = await this.pool.query<{ vector_json: unknown }>(
      "SELECT vector_json FROM embedding_cache WHERE cache_key = $1 AND model_id = $2",
      [cacheKey, modelId]
    );
    if (res.rows.length === 0) return null;
    return parseJsonPayload<number[]>(res.rows[0].vector_json);
  }

  public async setCachedEmbedding(
    modelId: string,
    contentHash: string,
    vector: number[]
  ): Promise<void> {
    await this.ensureInitialized();
    const cacheKey = `${modelId}::${contentHash}`;
    await this.pool.query(
      `INSERT INTO embedding_cache (cache_key, model_id, embedding_dimension, content_hash, vector_json)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (cache_key) DO UPDATE SET
         embedding_dimension = EXCLUDED.embedding_dimension,
         vector_json = EXCLUDED.vector_json`,
      [cacheKey, modelId, vector.length, contentHash, JSON.stringify(vector)]
    );
  }

  public async exportEmbeddingCache(limit = 5000): Promise<EmbeddingCacheExportRecord[]> {
    await this.ensureInitialized();
    const res = await this.pool.query<{
      model_id: string;
      content_hash: string;
      vector_json: unknown;
    }>("SELECT model_id, content_hash, vector_json FROM embedding_cache LIMIT $1", [limit]);
    return res.rows.map((r) => ({
      modelId: String(r.model_id),
      contentHash: String(r.content_hash),
      vector: parseJsonPayload<number[]>(r.vector_json),
    }));
  }

  public async upsertEmbeddingCacheBatch(records: EmbeddingCacheExportRecord[]): Promise<number> {
    await this.ensureInitialized();
    if (records.length === 0) return 0;
    await this.withTransaction(async (client) => {
      for (const r of records) {
        const cacheKey = `${r.modelId}::${r.contentHash}`;
        await client.query(
          `INSERT INTO embedding_cache (cache_key, model_id, embedding_dimension, content_hash, vector_json)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (cache_key) DO UPDATE SET
             embedding_dimension = EXCLUDED.embedding_dimension,
             vector_json = EXCLUDED.vector_json`,
          [cacheKey, r.modelId, r.vector.length, r.contentHash, JSON.stringify(r.vector)]
        );
      }
    });
    return records.length;
  }

  public async searchChunksByVector(
    queryVector: number[],
    options: VectorSearchOptions
  ): Promise<VectorSearchHitRecord[]> {
    await this.ensureInitialized();
    const space = resolveEmbeddingSpace(options.embeddingModel, options.embeddingDimension);
    const vecLiteral = formatPgVectorLiteral(queryVector, space.dimension);
    const minSim = options.minSimilarity ?? 0.18;
    const limit = Math.max(1, options.limit ?? 12);

    const params: unknown[] = [
      vecLiteral,
      options.embeddingModel,
      space.spaceId,
      space.dimension,
      minSim,
    ];
    const clauses: string[] = [
      `${space.columnName} IS NOT NULL`,
      `embedding_model = $2`,
      `embedding_space = $3`,
      `embedding_dimension = $4`,
      `(1 - (${space.columnName} <=> $1::vector)) >= $5`,
    ];

    if (options.docKind) {
      params.push(options.docKind);
      clauses.push(`doc_kind = $${params.length}`);
    }
    if (!options.includeExpired) {
      clauses.push("is_expired = FALSE");
    }
    if (options.domain && options.domain !== "All") {
      params.push(options.domain);
      clauses.push(`$${params.length} = ANY(domains)`);
    }
    if (options.category && options.category !== "All") {
      params.push(options.category);
      clauses.push(`category = $${params.length}`);
    }
    if (options.geography && options.geography !== "All") {
      params.push(`%${options.geography}%`);
      clauses.push(`geography ILIKE $${params.length}`);
    }

    params.push(limit * 3);
    const sql = `
      SELECT payload_json, (1 - (${space.columnName} <=> $1::vector)) AS similarity
      FROM document_chunks
      WHERE ${clauses.join(" AND ")}
      ORDER BY ${space.columnName} <=> $1::vector ASC
      LIMIT $${params.length}
    `;

    const res = await this.pool.query<{ payload_json: unknown; similarity: number }>(sql, params);
    const bestByDoc = new Map<string, VectorSearchHitRecord>();
    for (const row of res.rows) {
      const chunk = parseJsonPayload<DocumentChunk>(row.payload_json);
      const sim = Number(Number(row.similarity).toFixed(4));
      const prev = bestByDoc.get(chunk.docId);
      if (!prev || sim > prev.similarity) {
        bestByDoc.set(chunk.docId, { chunk, similarity: sim });
      }
    }

    return Array.from(bestByDoc.values())
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, limit);
  }

  public async recordResearchHistory(entry: ResearchHistoryEntry): Promise<void> {
    await this.ensureInitialized();
    await this.pool.query(
      `INSERT INTO research_history (
        id, user_id, workspace_id, objective, execution_mode, retrieval_mode,
        evidence_status, created_at, payload_json
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
      ON CONFLICT (id) DO UPDATE SET payload_json = EXCLUDED.payload_json`,
      [
        entry.id,
        entry.userId,
        entry.workspaceId,
        entry.objective,
        entry.executionMode,
        entry.retrievalMode,
        entry.evidenceStatus,
        entry.createdAt,
        JSON.stringify(entry),
      ]
    );
  }

  public async getResearchHistory(
    options: { userId?: string; workspaceId?: string; limit?: number } = {}
  ): Promise<ResearchHistoryEntry[]> {
    await this.ensureInitialized();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (options.userId) {
      params.push(options.userId);
      clauses.push(`user_id = $${params.length}`);
    }
    if (options.workspaceId) {
      params.push(options.workspaceId);
      clauses.push(`workspace_id = $${params.length}`);
    }
    params.push(options.limit ?? 25);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await this.pool.query<{ payload_json: unknown }>(
      `SELECT payload_json FROM research_history ${whereSql} ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );
    return res.rows.map((r) => parseJsonPayload<ResearchHistoryEntry>(r.payload_json));
  }

  public async upsertAgentSession(session: AgentSessionRecord): Promise<void> {
    await this.ensureInitialized();
    await this.pool.query(
      `INSERT INTO agent_sessions (session_id, user_id, workspace_id, app_name, mode, updated_at, payload_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
       ON CONFLICT (session_id) DO UPDATE SET
         mode = EXCLUDED.mode, updated_at = EXCLUDED.updated_at, payload_json = EXCLUDED.payload_json`,
      [
        session.sessionId,
        session.userId,
        session.workspaceId,
        session.appName,
        session.mode,
        session.updatedAt,
        JSON.stringify(session),
      ]
    );
  }

  public async getAgentSession(
    sessionId: string,
    userId?: string,
    workspaceId?: string
  ): Promise<AgentSessionRecord | null> {
    await this.ensureInitialized();
    const params: unknown[] = [sessionId];
    const clauses = ["session_id = $1"];
    if (userId) {
      params.push(userId);
      clauses.push(`user_id = $${params.length}`);
    }
    if (workspaceId) {
      params.push(workspaceId);
      clauses.push(`workspace_id = $${params.length}`);
    }
    const res = await this.pool.query<{ payload_json: unknown }>(
      `SELECT payload_json FROM agent_sessions WHERE ${clauses.join(" AND ")} LIMIT 1`,
      params
    );
    if (res.rows.length === 0) return null;
    return parseJsonPayload<AgentSessionRecord>(res.rows[0].payload_json);
  }

  public async listAgentSessions(
    options: { userId?: string; workspaceId?: string; limit?: number } = {}
  ): Promise<AgentSessionRecord[]> {
    await this.ensureInitialized();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (options.userId) {
      params.push(options.userId);
      clauses.push(`user_id = $${params.length}`);
    }
    if (options.workspaceId) {
      params.push(options.workspaceId);
      clauses.push(`workspace_id = $${params.length}`);
    }
    params.push(options.limit ?? 20);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await this.pool.query<{ payload_json: unknown }>(
      `SELECT payload_json FROM agent_sessions ${whereSql} ORDER BY updated_at DESC LIMIT $${params.length}`,
      params
    );
    return res.rows.map((r) => parseJsonPayload<AgentSessionRecord>(r.payload_json));
  }

  public async recordUserFeedback(feedback: UserFeedbackRecord): Promise<void> {
    await this.ensureInitialized();
    await this.pool.query(
      `INSERT INTO user_feedback (id, user_id, target_type, target_id, action, created_at, payload_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
       ON CONFLICT (id) DO UPDATE SET payload_json = EXCLUDED.payload_json`,
      [
        feedback.id,
        feedback.userId,
        feedback.targetType,
        feedback.targetId,
        feedback.action,
        feedback.createdAt,
        JSON.stringify(feedback),
      ]
    );
  }

  public async getUserFeedback(
    options: { userId?: string; targetId?: string; limit?: number } = {}
  ): Promise<UserFeedbackRecord[]> {
    await this.ensureInitialized();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (options.userId) {
      params.push(options.userId);
      clauses.push(`user_id = $${params.length}`);
    }
    if (options.targetId) {
      params.push(options.targetId);
      clauses.push(`target_id = $${params.length}`);
    }
    params.push(options.limit ?? 50);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await this.pool.query<{ payload_json: unknown }>(
      `SELECT payload_json FROM user_feedback ${whereSql} ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );
    return res.rows.map((r) => parseJsonPayload<UserFeedbackRecord>(r.payload_json));
  }

  public async listMemoryEntries(options: {
    userId: string;
    workspaceId?: string;
    tier?: MemoryTier;
    onlyConfirmed?: boolean;
    limit?: number;
  }): Promise<AgentMemoryEntry[]> {
    await this.ensureInitialized();
    const nowIso = new Date().toISOString();
    const params: unknown[] = [options.userId, nowIso];
    const clauses = [
      "user_id = $1",
      "(expires_at IS NULL OR expires_at > $2)",
    ];
    if (options.workspaceId) {
      params.push(options.workspaceId);
      clauses.push(`workspace_id = $${params.length}`);
    }
    if (options.tier) {
      params.push(options.tier);
      clauses.push(`tier = $${params.length}`);
    }
    if (options.onlyConfirmed) {
      clauses.push("confirmed = TRUE");
    }
    params.push(options.limit ?? 50);
    const res = await this.pool.query<{ payload_json: unknown }>(
      `SELECT payload_json FROM agent_memory WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT $${params.length}`,
      params
    );
    return res.rows.map((r) => parseJsonPayload<AgentMemoryEntry>(r.payload_json));
  }

  public async listAllMemoryEntries(limit = 5000): Promise<AgentMemoryEntry[]> {
    await this.ensureInitialized();
    const res = await this.pool.query<{ payload_json: unknown }>(
      "SELECT payload_json FROM agent_memory ORDER BY updated_at DESC LIMIT $1",
      [limit]
    );
    return res.rows.map((r) => parseJsonPayload<AgentMemoryEntry>(r.payload_json));
  }

  public async upsertMemoryEntry(entry: AgentMemoryEntry): Promise<AgentMemoryEntry> {
    await this.ensureInitialized();
    await this.pool.query(
      `INSERT INTO agent_memory (
        id, user_id, workspace_id, tier, memory_key, confirmed,
        consent_granted, expires_at, updated_at, payload_json
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
      ON CONFLICT (user_id, workspace_id, tier, memory_key) DO UPDATE SET
        confirmed = EXCLUDED.confirmed,
        consent_granted = EXCLUDED.consent_granted,
        expires_at = EXCLUDED.expires_at,
        updated_at = EXCLUDED.updated_at,
        payload_json = EXCLUDED.payload_json`,
      [
        entry.id,
        entry.userId,
        entry.workspaceId,
        entry.tier,
        entry.memoryKey,
        Boolean(entry.confirmed),
        Boolean(entry.consentGranted),
        entry.expiresAt ?? null,
        entry.updatedAt,
        JSON.stringify(entry),
      ]
    );
    return entry;
  }

  public async deleteMemoryEntry(
    id: string,
    userId: string,
    workspaceId?: string
  ): Promise<boolean> {
    await this.ensureInitialized();
    const params: unknown[] = [id, userId];
    let sql = "DELETE FROM agent_memory WHERE id = $1 AND user_id = $2";
    if (workspaceId) {
      params.push(workspaceId);
      sql += ` AND workspace_id = $${params.length}`;
    }
    const res = await this.pool.query(sql, params);
    return (res.rowCount ?? 0) > 0;
  }

  public async listKgEntities(
    options: { entityType?: KgEntityType; query?: string; limit?: number } = {}
  ): Promise<KgEntity[]> {
    await this.ensureInitialized();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (options.entityType) {
      params.push(options.entityType);
      clauses.push(`entity_type = $${params.length}`);
    }
    if (options.query?.trim()) {
      params.push(`%${options.query.trim().toLowerCase()}%`);
      clauses.push(`(LOWER(name) LIKE $${params.length} OR LOWER(normalized_key) LIKE $${params.length})`);
    }
    params.push(options.limit ?? 200);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await this.pool.query<{ payload_json: unknown }>(
      `SELECT payload_json FROM kg_entities ${whereSql} ORDER BY updated_at DESC LIMIT $${params.length}`,
      params
    );
    return res.rows.map((r) => parseJsonPayload<KgEntity>(r.payload_json));
  }

  public async upsertKgEntities(entities: KgEntity[]): Promise<number> {
    await this.ensureInitialized();
    if (entities.length === 0) return 0;
    await this.withTransaction(async (client) => {
      for (const entity of entities) {
        await client.query(
          `INSERT INTO kg_entities (
            id, normalized_key, name, entity_type, verification_status, updated_at, payload_json
          ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
          ON CONFLICT (normalized_key) DO UPDATE SET
            name = EXCLUDED.name,
            verification_status = CASE
              WHEN kg_entities.verification_status = 'verified_evidence' THEN 'verified_evidence'
              ELSE EXCLUDED.verification_status
            END,
            updated_at = EXCLUDED.updated_at,
            payload_json = EXCLUDED.payload_json`,
          [
            entity.id,
            entity.normalizedKey,
            entity.name,
            entity.entityType,
            entity.verificationStatus,
            entity.updatedAt,
            JSON.stringify(entity),
          ]
        );
      }
    });
    return entities.length;
  }

  public async listKgEdges(
    options: { entityId?: string; relationType?: KgRelationType; limit?: number } = {}
  ): Promise<KgEdge[]> {
    await this.ensureInitialized();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (options.entityId) {
      params.push(options.entityId);
      clauses.push(`(source_entity_id = $${params.length} OR target_entity_id = $${params.length})`);
    }
    if (options.relationType) {
      params.push(options.relationType);
      clauses.push(`relation_type = $${params.length}`);
    }
    params.push(options.limit ?? 400);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await this.pool.query<{ payload_json: unknown }>(
      `SELECT payload_json FROM kg_edges ${whereSql} ORDER BY weight DESC, updated_at DESC LIMIT $${params.length}`,
      params
    );
    return res.rows.map((r) => parseJsonPayload<KgEdge>(r.payload_json));
  }

  public async upsertKgEdges(edges: KgEdge[]): Promise<number> {
    await this.ensureInitialized();
    if (edges.length === 0) return 0;
    await this.withTransaction(async (client) => {
      for (const edge of edges) {
        await client.query(
          `INSERT INTO kg_edges (
            id, source_entity_id, target_entity_id, relation_type,
            verification_status, weight, updated_at, payload_json
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
          ON CONFLICT (id) DO UPDATE SET
            weight = GREATEST(kg_edges.weight, EXCLUDED.weight),
            verification_status = CASE
              WHEN kg_edges.verification_status = 'verified_evidence' THEN 'verified_evidence'
              ELSE EXCLUDED.verification_status
            END,
            updated_at = EXCLUDED.updated_at,
            payload_json = EXCLUDED.payload_json`,
          [
            edge.id,
            edge.sourceEntityId,
            edge.targetEntityId,
            edge.relationType,
            edge.verificationStatus,
            edge.weight,
            edge.updatedAt,
            JSON.stringify(edge),
          ]
        );
      }
    });
    return edges.length;
  }

  public async queryKgSubgraph(options: KgSubgraphQueryOptions): Promise<KgSubgraphResult> {
    await this.ensureInitialized();
    const maxHops = Math.min(3, Math.max(1, options.maxHops ?? 2));
    const maxNodes = Math.max(10, options.maxNodes ?? 150);
    const maxEdges = Math.max(10, options.maxEdges ?? 250);

    const [entCountRes, edgeCountRes] = await Promise.all([
      this.pool.query<{ cnt: string }>("SELECT COUNT(*) AS cnt FROM kg_entities"),
      this.pool.query<{ cnt: string }>("SELECT COUNT(*) AS cnt FROM kg_edges"),
    ]);
    const totalEntities = Number(entCountRes.rows[0]?.cnt ?? 0);
    const totalEdges = Number(edgeCountRes.rows[0]?.cnt ?? 0);

    let seedIds: string[] = [...(options.seedEntityIds ?? [])];
    const terms = (options.queryTerms ?? [])
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 2);

    if (seedIds.length === 0) {
      const clauses: string[] = [];
      const params: unknown[] = [];
      if (options.entityType) {
        params.push(options.entityType);
        clauses.push(`entity_type = $${params.length}`);
      }
      if (terms.length > 0) {
        const termOrs: string[] = [];
        for (const t of terms.slice(0, 8)) {
          params.push(`%${t}%`);
          const p = `$${params.length}`;
          termOrs.push(`(LOWER(name) LIKE ${p} OR LOWER(normalized_key) LIKE ${p} OR LOWER(payload_json::text) LIKE ${p})`);
        }
        clauses.push(`(${termOrs.join(" OR ")})`);
      }
      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      params.push(terms.length > 0 ? 24 : 8);
      const seedRes = await this.pool.query<{ id: string }>(
        `SELECT id FROM kg_entities ${whereSql} ORDER BY updated_at DESC LIMIT $${params.length}`,
        params
      );
      seedIds = seedRes.rows.map((r) => String(r.id));
    }

    if (seedIds.length === 0) {
      return {
        entities: [],
        edges: [],
        totalEntities,
        totalEdges,
        seedEntityIds: [],
        degreeByEntity: {},
      };
    }

    // Indexed Postgres WITH RECURSIVE bounded traversal (eliminates arbitrary global table truncation)
    const verifiedFilter = options.verifiedOnly ? "AND e.verification_status = 'verified_evidence'" : "";
    const cteRes = await this.pool.query<{ edge_payload: unknown }>(
      `WITH RECURSIVE graph_hop AS (
         SELECT unnest($1::text[]) AS entity_id, 0 AS depth
         UNION
         SELECT
           CASE WHEN e.source_entity_id = gh.entity_id THEN e.target_entity_id ELSE e.source_entity_id END AS entity_id,
           gh.depth + 1
         FROM graph_hop gh
         JOIN kg_edges e
           ON (e.source_entity_id = gh.entity_id OR e.target_entity_id = gh.entity_id)
         WHERE gh.depth < $2 ${verifiedFilter}
       ),
       sub_edges AS (
         SELECT DISTINCT ON (e.id) e.payload_json AS edge_payload, e.weight, e.updated_at
         FROM kg_edges e
         WHERE (e.source_entity_id IN (SELECT entity_id FROM graph_hop)
            OR e.target_entity_id IN (SELECT entity_id FROM graph_hop))
           ${verifiedFilter}
         ORDER BY e.id, e.weight DESC
       )
       SELECT edge_payload FROM sub_edges ORDER BY weight DESC, updated_at DESC LIMIT $3`,
      [seedIds, maxHops, maxEdges]
    );

    const edges = cteRes.rows.map((r) => parseJsonPayload<KgEdge>(r.edge_payload));
    const nodeIdSet = new Set<string>(seedIds);
    for (const edge of edges) {
      if (nodeIdSet.size < maxNodes) nodeIdSet.add(edge.sourceEntityId);
      if (nodeIdSet.size < maxNodes) nodeIdSet.add(edge.targetEntityId);
    }
    const nodeIds = Array.from(nodeIdSet).slice(0, maxNodes);

    const entRes = await this.pool.query<{ payload_json: unknown }>(
      "SELECT payload_json FROM kg_entities WHERE id = ANY($1::text[])",
      [nodeIds]
    );
    const entities = entRes.rows.map((r) => parseJsonPayload<KgEntity>(r.payload_json));

    const degRes = await this.pool.query<{ id: string; deg: string }>(
      `SELECT id, COUNT(*) AS deg FROM (
         SELECT source_entity_id AS id FROM kg_edges WHERE source_entity_id = ANY($1::text[])
         UNION ALL
         SELECT target_entity_id AS id FROM kg_edges WHERE target_entity_id = ANY($1::text[])
       ) d GROUP BY id`,
      [nodeIds]
    );
    const degreeByEntity: Record<string, number> = {};
    for (const row of degRes.rows) {
      degreeByEntity[String(row.id)] = Number(row.deg);
    }

    return {
      entities,
      edges,
      totalEntities,
      totalEdges,
      seedEntityIds: seedIds,
      degreeByEntity,
    };
  }

  public async getStats(): Promise<StorageStats> {
    await this.ensureInitialized();
    const [opps, sigs, runs] = await Promise.all([
      this.getOpportunities({ includeExpired: true }),
      this.getSignals(),
      this.getIngestionHistory(20),
    ]);
    const lastSuccessRun = runs.find((r) => r.sourcesSucceeded > 0) ?? null;
    const totalRes = await this.pool.query<{ cnt: string }>("SELECT COUNT(*) AS cnt FROM ingestion_runs");

    return {
      backend: "postgres",
      location: this.location,
      totalOpportunities: opps.length,
      liveOpportunities: opps.filter((o) => o.freshnessStatus === "live").length,
      cachedOpportunities: opps.filter((o) => o.freshnessStatus === "cached").length,
      expiredOpportunities: opps.filter((o) => o.freshnessStatus === "expired" || o.isExpired).length,
      totalSignals: sigs.length,
      liveSignals: sigs.filter((s) => s.freshnessStatus === "live" || s.freshnessStatus === "cached").length,
      lastSuccessfulSyncAt: lastSuccessRun?.completedAt ?? null,
      totalIngestionRuns: Number(totalRes.rows[0]?.cnt ?? runs.length),
    };
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }
}
