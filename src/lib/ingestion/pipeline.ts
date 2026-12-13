import crypto from "node:crypto";
import type {
  IngestionRunSummary,
  IntelligenceSignal,
  Opportunity,
  SourceHealthRecord,
} from "../../types/index";
import { getVantageCache } from "../cache/redisCache";
import { syncKnowledgeGraphFromStore } from "../graph/traversal";
import { logEvent } from "../logging/logger";
import { recordIngestionMetric } from "../observability/telemetry";
import { CachedEmbeddingService, ensureChunksIndexed } from "../rag";
import { getIntelligenceStore, type IntelligenceStore } from "../storage";
import { SOURCE_REGISTRY } from "./registry";
import {
  deduplicateOpportunities,
  normalizeOpportunity,
  normalizeSignal,
} from "./normalize";
import type { SourceAdapter } from "./types";
import { devpostAdapter } from "./adapters/devpost";
import { grantsGovAdapter } from "./adapters/grantsGov";
import { confsTechAdapter } from "./adapters/confsTech";
import { remotiveAdapter } from "./adapters/remotive";
import { arbeitnowAdapter } from "./adapters/arbeitnow";
import { arxivAdapter } from "./adapters/arxiv";
import { hfPapersAdapter } from "./adapters/hfPapers";
import { hnOpportunitiesAdapter } from "./adapters/hnOpportunities";

export const ALL_ADAPTERS: SourceAdapter[] = [
  devpostAdapter,
  grantsGovAdapter,
  confsTechAdapter,
  remotiveAdapter,
  arbeitnowAdapter,
  arxivAdapter,
  hfPapersAdapter,
  hnOpportunitiesAdapter,
];

export interface RunIngestionOptions {
  sourceIds?: string[];
  store?: IntelligenceStore;
  adapters?: SourceAdapter[];
  triggeredBy?: IngestionRunSummary["triggeredBy"];
}

/**
 * Runs the modular ingestion pipeline across selected or all enabled source adapters.
 * Isolates source failures, preserves previously cached data, deduplicates records,
 * updates source health metrics, and persists everything atomically.
 */
export async function runIngestionPipeline(
  options: RunIngestionOptions = {}
): Promise<IngestionRunSummary> {
  const store = options.store ?? getIntelligenceStore();
  const adaptersPool = options.adapters ?? ALL_ADAPTERS;
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;

  const selectedAdapters = adaptersPool.filter((adapter) => {
    if (!adapter.definition.enabled) return false;
    if (options.sourceIds && options.sourceIds.length > 0) {
      return options.sourceIds.includes(adapter.definition.sourceId);
    }
    return true;
  });

  const existingHealth = await store.getSourceHealth();
  const healthMap = new Map<string, SourceHealthRecord>(
    existingHealth.map((h) => [h.sourceId, h])
  );

  const sourceResults: IngestionRunSummary["sourceResults"] = [];
  let totalFetched = 0;
  let totalNewOpps = 0;
  let totalUpdatedOpps = 0;
  let totalNewSignals = 0;
  let totalDupSkipped = 0;
  let sourcesSucceeded = 0;
  let sourcesFailed = 0;

  // Run adapters with bounded concurrency (max 3 concurrent outbound fetches)
  const queue = [...selectedAdapters];
  const worker = async () => {
    while (queue.length > 0) {
      const adapter = queue.shift();
      if (!adapter) break;

      const def = adapter.definition;
      const attemptAt = new Date().toISOString();
      const attemptStart = Date.now();
      const prevHealth = healthMap.get(def.sourceId);

      try {
        const fetched = await adapter.fetch(attemptAt);
        const normalizedOpps: Opportunity[] = [];
        for (const rawOpp of fetched.opportunities) {
          const norm = normalizeOpportunity(rawOpp, attemptAt);
          if (norm) normalizedOpps.push(norm);
        }

        const { unique: dedupedOpps, duplicatesRemoved: batchDups } =
          deduplicateOpportunities(normalizedOpps);

        const normalizedSignals: IntelligenceSignal[] = [];
        for (const rawSig of fetched.signals) {
          const normSig = normalizeSignal(rawSig, attemptAt);
          if (normSig) normalizedSignals.push(normSig);
        }

        const oppOutcome = await store.upsertOpportunities(dedupedOpps);
        const sigOutcome = await store.upsertSignals(normalizedSignals);

        const fetchedCount = fetched.opportunities.length + fetched.signals.length;
        const dupCount = batchDups + oppOutcome.duplicatesSkipped + sigOutcome.duplicatesSkipped;
        const latencyMs = fetched.latencyMs || Date.now() - attemptStart;

        totalFetched += fetchedCount;
        totalNewOpps += oppOutcome.inserted;
        totalUpdatedOpps += oppOutcome.updated;
        totalNewSignals += sigOutcome.inserted;
        totalDupSkipped += dupCount;
        sourcesSucceeded++;

        const health: SourceHealthRecord = {
          sourceId: def.sourceId,
          name: def.name,
          kind: def.kind,
          baseUrl: def.baseUrl,
          enabled: def.enabled,
          status: fetchedCount > 0 ? "healthy" : "degraded",
          lastAttemptAt: attemptAt,
          lastSuccessAt: attemptAt,
          lastLatencyMs: latencyMs,
          itemsFetched: fetchedCount,
          itemsPersisted: oppOutcome.inserted + oppOutcome.updated + sigOutcome.inserted + sigOutcome.updated,
          duplicatesSkipped: dupCount,
          consecutiveFailures: 0,
          lastError: null,
          rateLimitPerMinute: def.rateLimitPerMinute,
          priorityFocus: def.priorityFocus,
        };
        await store.upsertSourceHealth(health);

        sourceResults.push({
          sourceId: def.sourceId,
          name: def.name,
          ok: true,
          latencyMs,
          fetchedCount,
          persistedOpportunities: oppOutcome.inserted + oppOutcome.updated,
          persistedSignals: sigOutcome.inserted + sigOutcome.updated,
          duplicatesSkipped: dupCount,
        });

        logEvent("info", "ingestion_source_succeeded", {
          runId,
          sourceId: def.sourceId,
          latencyMs,
          fetchedCount,
          insertedOpps: oppOutcome.inserted,
          insertedSignals: sigOutcome.inserted,
          duplicatesSkipped: dupCount,
        });
      } catch (err) {
        const latencyMs = Date.now() - attemptStart;
        const message = err instanceof Error ? err.message : String(err);
        sourcesFailed++;

        const failures = (prevHealth?.consecutiveFailures ?? 0) + 1;
        const health: SourceHealthRecord = {
          sourceId: def.sourceId,
          name: def.name,
          kind: def.kind,
          baseUrl: def.baseUrl,
          enabled: def.enabled,
          status: failures >= 3 ? "failing" : "degraded",
          lastAttemptAt: attemptAt,
          lastSuccessAt: prevHealth?.lastSuccessAt ?? null,
          lastLatencyMs: latencyMs,
          itemsFetched: 0,
          itemsPersisted: 0,
          duplicatesSkipped: 0,
          consecutiveFailures: failures,
          lastError: message,
          rateLimitPerMinute: def.rateLimitPerMinute,
          priorityFocus: def.priorityFocus,
        };
        await store.upsertSourceHealth(health);

        sourceResults.push({
          sourceId: def.sourceId,
          name: def.name,
          ok: false,
          latencyMs,
          fetchedCount: 0,
          persistedOpportunities: 0,
          persistedSignals: 0,
          duplicatesSkipped: 0,
          error: message,
        });

        logEvent("error", "ingestion_source_failed", {
          runId,
          sourceId: def.sourceId,
          latencyMs,
          error: message,
        });
      }
    }
  };

  await Promise.all([worker(), worker(), worker()]);

  const expiredMarked = await store.markExpiredOpportunities(new Date().toISOString());

  // Phase 2: Incrementally chunk & embed persisted records for vector/hybrid RAG
  let newlyIndexedChunks = 0;
  try {
    const [allOpps, allSignals] = await Promise.all([
      store.getOpportunities({ includeExpired: true }),
      store.getSignals(),
    ]);
    const embeddingService = new CachedEmbeddingService(store);
    const indexOutcome = await ensureChunksIndexed(
      allOpps,
      allSignals,
      store,
      embeddingService
    );
    newlyIndexedChunks = indexOutcome.newlyIndexedCount;
    await syncKnowledgeGraphFromStore(store, {
      opportunities: allOpps,
      signals: allSignals,
    });
  } catch (err) {
    logEvent("warn", "post_ingestion_chunk_indexing_failed", {
      runId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const completedAt = new Date().toISOString();

  const summary: IngestionRunSummary = {
    runId,
    startedAt,
    completedAt,
    durationMs: Date.now() - startedMs,
    triggeredBy: options.triggeredBy ?? "manual",
    sourcesAttempted: selectedAdapters.length,
    sourcesSucceeded,
    sourcesFailed,
    totalFetched,
    newOpportunities: totalNewOpps,
    updatedOpportunities: totalUpdatedOpps,
    newSignals: totalNewSignals,
    duplicatesSkipped: totalDupSkipped,
    expiredMarked,
    sourceResults,
  };

  await store.recordIngestionRun(summary);

  // Invalidate cached query reports and record per-source freshness TTL
  try {
    const cache = getVantageCache();
    await cache.invalidatePrefix("vantage:q:");
    for (const r of sourceResults) {
      await cache.setJson(
        `vantage:fresh:${r.sourceId}`,
        { ok: r.ok, syncedAt: completedAt, persisted: r.persistedOpportunities + r.persistedSignals },
        600
      );
    }
  } catch {
    // Non-fatal cache invalidation error
  }

  recordIngestionMetric(sourcesFailed > 0 && sourcesSucceeded === 0);

  logEvent("info", "ingestion_run_completed", {
    runId,
    durationMs: summary.durationMs,
    sourcesSucceeded,
    sourcesFailed,
    newOpportunities: totalNewOpps,
    newSignals: totalNewSignals,
    expiredMarked,
    newlyIndexedChunks,
  });

  return summary;
}

/**
 * Returns health records for all registered sources, merging persisted telemetry
 * with registry defaults for never-synced sources.
 */
export async function getAllSourceHealth(
  store: IntelligenceStore = getIntelligenceStore()
): Promise<SourceHealthRecord[]> {
  const stored = await store.getSourceHealth();
  const map = new Map(stored.map((s) => [s.sourceId, s]));

  return SOURCE_REGISTRY.map((def) => {
    const existing = map.get(def.sourceId);
    if (existing) return existing;
    return {
      sourceId: def.sourceId,
      name: def.name,
      kind: def.kind,
      baseUrl: def.baseUrl,
      enabled: def.enabled,
      status: "never_synced",
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastLatencyMs: null,
      itemsFetched: 0,
      itemsPersisted: 0,
      duplicatesSkipped: 0,
      consecutiveFailures: 0,
      lastError: null,
      rateLimitPerMinute: def.rateLimitPerMinute,
      priorityFocus: def.priorityFocus,
    };
  });
}
