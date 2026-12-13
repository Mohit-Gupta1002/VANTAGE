import type {
  DataFreshness,
  DocumentChunk,
  DomainType,
  FutureScenario,
  IntelligenceSignal,
  Opportunity,
  OpportunityCategory,
  RemoteAvailability,
  ResearchEvidenceExcerpt,
  ResearchExecutionTrace,
  ResearchReport,
  RetrievalMode,
  RetrievalTraceStage,
} from "../../types/index";
import {
  RAW_FUTURE_SCENARIOS,
  RAW_HISTORICAL_EVENTS,
  RAW_SIGNALS,
  SEED_OPPORTUNITIES,
} from "../data/seed";
import {
  CachedEmbeddingService,
  chunkOpportunity,
  chunkSignal,
  ensureChunksIndexed,
  fuseWithRRF,
  rerankCandidates,
  searchVectorChunks,
  synthesizeGroundedClaims,
  type GroundedChunkInput,
} from "../rag";
import { getIntelligenceStore, type IntelligenceStore } from "../storage";
import { recordRetrievalMetric } from "../observability/telemetry";
import { BM25Ranker } from "./bm25";
import { getVantageCache } from "../cache/redisCache";
import { executeGraphRagExpansion } from "../graph/graphRag";
import { analyzeDomainIntersection } from "./intersections";
import type { IntelligenceRetriever, RetrievalFilter, RetrievedItem } from "./retrieverInterface";

export interface ResearchQueryParams {
  query: string;
  domain?: DomainType | "All";
  category?: OpportunityCategory | "All";
  geography?: string;
  remoteAvailability?: RemoteAvailability | "All";
  includeExpired?: boolean;
  includeDemoFallback?: boolean;
  deepSynthesize?: boolean;
  retrievalMode?: RetrievalMode;
  enableGemini?: boolean;
  minVectorSimilarity?: number;
  limit?: number;
  store?: IntelligenceStore;
  opportunitiesOverride?: Opportunity[];
  signalsOverride?: IntelligenceSignal[];
}

function matchesOppFilters(opp: Opportunity, filter: RetrievalFilter): boolean {
  if (!filter.includeExpired && opp.isExpired) return false;
  if (filter.freshness && filter.freshness !== "all" && opp.freshnessStatus !== filter.freshness) {
    return false;
  }
  if (filter.domain && filter.domain !== "All" && !opp.domains.includes(filter.domain)) {
    return false;
  }
  if (filter.category && filter.category !== "All" && opp.category !== filter.category) {
    return false;
  }
  if (
    filter.geography &&
    filter.geography !== "All" &&
    !opp.geography.toLowerCase().includes(filter.geography.toLowerCase())
  ) {
    return false;
  }
  if (
    filter.remoteAvailability &&
    filter.remoteAvailability !== "All" &&
    opp.remoteAvailability !== filter.remoteAvailability
  ) {
    return false;
  }
  return true;
}

function matchesSignalFilters(sig: IntelligenceSignal, filter: RetrievalFilter): boolean {
  if (filter.freshness && filter.freshness !== "all" && (sig.freshnessStatus ?? "live") !== filter.freshness) {
    return false;
  }
  if (filter.domain && filter.domain !== "All" && sig.domain !== filter.domain) {
    return false;
  }
  if (
    filter.geography &&
    filter.geography !== "All" &&
    !sig.geography.toLowerCase().includes(filter.geography.toLowerCase())
  ) {
    return false;
  }
  return true;
}

export class LexicalBM25Retriever implements IntelligenceRetriever {
  public readonly mode = "lexical_bm25" as const;
  private readonly opportunities: Opportunity[];
  private readonly signals: IntelligenceSignal[];

  constructor(opportunities: Opportunity[], signals: IntelligenceSignal[]) {
    this.opportunities = opportunities;
    this.signals = signals;
  }

  public async retrieveOpportunities(
    query: string,
    filter: RetrievalFilter = {}
  ): Promise<Array<RetrievedItem<Opportunity>>> {
    const candidates = this.opportunities.filter((o) => matchesOppFilters(o, filter));
    const ranker = new BM25Ranker(
      candidates.map((opp) => ({
        id: opp.id,
        item: opp,
        titleText: `${opp.title} ${opp.organization ?? ""}`,
        tagsText: `${opp.domains.join(" ")} ${(opp.domainTags ?? []).join(" ")} ${opp.category} ${opp.geography}`,
        bodyText: `${opp.summary} ${(opp.evidenceExcerpts ?? []).join(" ")} ${(opp.eligibilityCriteria ?? []).join(" ")}`,
      }))
    );

    return ranker.search(query, filter.limit ?? 8, 0.45).map((hit) => ({
      item: hit.item,
      score: hit.score,
      matchedTerms: hit.matchedTerms,
      retrievalMethod: "bm25_lexical",
    }));
  }

  public async retrieveSignals(
    query: string,
    filter: RetrievalFilter = {}
  ): Promise<Array<RetrievedItem<IntelligenceSignal>>> {
    const candidates = this.signals.filter((s) => matchesSignalFilters(s, filter));
    const ranker = new BM25Ranker(
      candidates.map((sig) => ({
        id: sig.id,
        item: sig,
        titleText: sig.title,
        tagsText: `${sig.domain} ${sig.tags.join(" ")} ${sig.geography} ${sig.signalType}`,
        bodyText: `${sig.summary} ${sig.whyItMatters} ${(sig.evidenceExcerpts ?? []).join(" ")}`,
      }))
    );

    return ranker.search(query, filter.limit ?? 8, 0.45).map((hit) => ({
      item: hit.item,
      score: hit.score,
      matchedTerms: hit.matchedTerms,
      retrievalMethod: "bm25_lexical",
    }));
  }
}

/**
 * Evidence-grounded intelligence query engine (Phase 2 Hybrid RAG).
 * Supports lexical BM25, vector semantic search, Reciprocal Rank Fusion (RRF),
 * deterministic multi-signal reranking, and verified claim-level synthesis.
 * Never invents fallback matches or presents predefined scenarios as live AI research.
 */
export async function executeResearchQuery(
  params: ResearchQueryParams
): Promise<ResearchReport> {
  const totalStartMs = performance.now();
  const stages: RetrievalTraceStage[] = [];
  const store = params.store ?? getIntelligenceStore();
  const cleanQuery = params.query.trim();
  const limit = Math.max(1, Math.min(20, params.limit ?? 6));
  const requestedMode: RetrievalMode = params.retrievalMode ?? "hybrid_rrf";
  const minVectorSimilarity = params.minVectorSimilarity ?? 0.38;
  const cache = getVantageCache();
  const canUseQueryCache =
    !params.opportunitiesOverride && !params.signalsOverride && requestedMode !== "graph_rag";
  const queryCacheKey = canUseQueryCache
    ? cache.buildPublicQueryKey({
      query: cleanQuery,
      mode: requestedMode,
      domain: params.domain,
      geography: params.geography,
      storeLocation: store.location,
    })
    : null;

  if (queryCacheKey && params.includeDemoFallback !== false) {
    const cachedReport = await cache.getJson<ResearchReport>(queryCacheKey);
    if (cachedReport) {
      return {
        ...cachedReport,
        executionTrace: cachedReport.executionTrace
          ? {
            ...cachedReport.executionTrace,
            cacheStats: {
              ...cachedReport.executionTrace.cacheStats,
              redisCacheHit: true,
              cacheBackend: cache.getBackendKind(),
            },
          }
          : undefined,
      };
    }
  }

  const filter: RetrievalFilter = {
    domain: params.domain,
    category: params.category,
    geography: params.geography,
    remoteAvailability: params.remoteAvailability,
    includeExpired: params.includeExpired ?? false,
    limit,
  };

  const tLoadStart = performance.now();
  const persistedOpps =
    params.opportunitiesOverride ??
    (await store.getOpportunities({ includeExpired: filter.includeExpired }));
  const persistedSignals = params.signalsOverride ?? (await store.getSignals());

  const hasLiveCorpus = persistedOpps.length > 0 || persistedSignals.length > 0;
  const useDemoFallback = Boolean(params.includeDemoFallback) && !hasLiveCorpus;

  const oppCorpus = hasLiveCorpus
    ? persistedOpps
    : useDemoFallback
      ? SEED_OPPORTUNITIES
      : [];
  const sigCorpus = hasLiveCorpus
    ? persistedSignals
    : useDemoFallback
      ? RAW_SIGNALS
      : [];

  const filteredOpps = oppCorpus.filter((o) => matchesOppFilters(o, filter));
  const filteredSigs = sigCorpus.filter((s) => matchesSignalFilters(s, filter));
  stages.push({
    stage: "corpus_load",
    durationMs: Number((performance.now() - tLoadStart).toFixed(2)),
    candidateCount: filteredOpps.length + filteredSigs.length,
    notes: hasLiveCorpus
      ? `Loaded ${filteredOpps.length} filtered opportunities and ${filteredSigs.length} signals.`
      : useDemoFallback
        ? "Live corpus empty; loaded demonstration records with explicit DEMO attribution."
        : "Live corpus empty; demo fallback disabled.",
  });

  const oppById = new Map(filteredOpps.map((o) => [o.id, o]));
  const sigById = new Map(filteredSigs.map((s) => [s.id, s]));
  const bestChunkByDocId = new Map<string, DocumentChunk>();

  let embeddingProvider: ResearchExecutionTrace["embeddingProvider"] = "none";
  let embeddingSpace: ResearchExecutionTrace["embeddingSpace"] = undefined;
  let embeddingDimension: number | undefined = undefined;
  let vectorBackend: ResearchExecutionTrace["vectorBackend"] = "none";
  let cacheHits = 0;
  let cacheMisses = 0;
  let embeddingTokens = 0;
  let embeddingUsd = 0;
  const disclosures = new Set<string>();

  // 1. Lexical BM25 Retrieval
  const candidatePoolSize = Math.max(limit * 2, 12);
  let bm25OppHits: Array<RetrievedItem<Opportunity>> = [];
  let bm25SigHits: Array<RetrievedItem<IntelligenceSignal>> = [];

  if (requestedMode !== "semantic") {
    const tBm25Start = performance.now();
    const retriever = new LexicalBM25Retriever(filteredOpps, filteredSigs);
    [bm25OppHits, bm25SigHits] = await Promise.all([
      retriever.retrieveOpportunities(cleanQuery, { ...filter, limit: candidatePoolSize }),
      retriever.retrieveSignals(cleanQuery, { ...filter, limit: candidatePoolSize }),
    ]);
    stages.push({
      stage: "bm25_lexical",
      durationMs: Number((performance.now() - tBm25Start).toFixed(2)),
      candidateCount: bm25OppHits.length + bm25SigHits.length,
      notes: `BM25 field-weighted search matched ${bm25OppHits.length} opportunities and ${bm25SigHits.length} signals.`,
    });
  }

  // 2. Vector Semantic Retrieval over Persisted Metadata-Aware Chunks
  const vectorOppHits: Array<{ id: string; item: Opportunity; score: number; chunk: DocumentChunk }> = [];
  const vectorSigHits: Array<{ id: string; item: IntelligenceSignal; score: number; chunk: DocumentChunk }> = [];

  if (requestedMode !== "bm25") {
    const tVecStart = performance.now();
    const embeddingService = new CachedEmbeddingService(store, undefined, {
      allowCloud: params.enableGemini ?? true,
    });
    const indexed = await ensureChunksIndexed(filteredOpps, filteredSigs, store, embeddingService);
    embeddingProvider = indexed.providerKind;
    const activeSpace = embeddingService.getActiveSpace();
    embeddingSpace = activeSpace.spaceId;
    embeddingDimension = indexed.dimension;
    vectorBackend = store.backend === "postgres" ? "pgvector" : "sqlite_memory";
    cacheHits += indexed.cacheHits;
    cacheMisses += indexed.cacheMisses;
    embeddingTokens += indexed.embeddingTokens;
    embeddingUsd += indexed.estimatedUsd;
    if (indexed.fallbackDisclosure) disclosures.add(indexed.fallbackDisclosure);

    if (indexed.chunks.length > 0 && cleanQuery.length > 0) {
      const qEmb = await embeddingService.embedWithCache([cleanQuery]);
      embeddingProvider = qEmb.providerKind;
      cacheHits += qEmb.cacheHits;
      cacheMisses += qEmb.cacheMisses;
      embeddingTokens += qEmb.tokensProcessed;
      embeddingUsd += qEmb.estimatedUsd;
      if (qEmb.fallbackDisclosure) disclosures.add(qEmb.fallbackDisclosure);

      const queryVector = qEmb.vectors[0] ?? [];
      const effectiveVectorMinSim =
        params.minVectorSimilarity ??
        (qEmb.providerKind === "gemini" ? 0.60 : minVectorSimilarity);
      const usePgVectorSql =
        store.backend === "postgres" &&
        !params.opportunitiesOverride &&
        !params.signalsOverride &&
        hasLiveCorpus;

      const rawVecOpps = usePgVectorSql
        ? (
          await store.searchChunksByVector(queryVector, {
            embeddingModel: qEmb.modelId,
            embeddingDimension: queryVector.length,
            docKind: "opportunity",
            includeExpired: filter.includeExpired,
            domain: filter.domain,
            category: filter.category,
            geography: filter.geography,
            limit: candidatePoolSize,
            minSimilarity: effectiveVectorMinSim,
          })
        ).map((h) => ({ chunk: h.chunk, score: h.similarity }))
        : searchVectorChunks(
          queryVector,
          indexed.chunks,
          filter,
          "opportunity",
          candidatePoolSize,
          effectiveVectorMinSim,
          qEmb.modelId
        );

      const rawVecSigs = usePgVectorSql
        ? (
          await store.searchChunksByVector(queryVector, {
            embeddingModel: qEmb.modelId,
            embeddingDimension: queryVector.length,
            docKind: "signal",
            includeExpired: filter.includeExpired,
            domain: filter.domain,
            category: filter.category,
            geography: filter.geography,
            limit: candidatePoolSize,
            minSimilarity: effectiveVectorMinSim,
          })
        ).map((h) => ({ chunk: h.chunk, score: h.similarity }))
        : searchVectorChunks(
          queryVector,
          indexed.chunks,
          filter,
          "signal",
          candidatePoolSize,
          effectiveVectorMinSim,
          qEmb.modelId
        );

      for (const hit of rawVecOpps) {
        const opp = oppById.get(hit.chunk.docId);
        if (opp) {
          vectorOppHits.push({ id: opp.id, item: opp, score: hit.score, chunk: hit.chunk });
          bestChunkByDocId.set(opp.id, hit.chunk);
        }
      }
      for (const hit of rawVecSigs) {
        const sig = sigById.get(hit.chunk.docId);
        if (sig) {
          vectorSigHits.push({ id: sig.id, item: sig, score: hit.score, chunk: hit.chunk });
          bestChunkByDocId.set(sig.id, hit.chunk);
        }
      }
    }

    stages.push({
      stage: "vector_semantic",
      durationMs: Number((performance.now() - tVecStart).toFixed(2)),
      candidateCount: vectorOppHits.length + vectorSigHits.length,
      notes: `Searched ${indexed.chunks.length} chunks (${embeddingProvider}, ${vectorBackend}, dim=${embeddingDimension}); cache=${cacheHits} hits/${cacheMisses} misses.`,
    });
  }

  // 3. Selection / Reciprocal Rank Fusion / Reranking
  let oppHits: Array<RetrievedItem<Opportunity>> = [];
  let sigHits: Array<RetrievedItem<IntelligenceSignal>> = [];

  let graphRagTrace: ResearchReport["graphRagTrace"] | undefined;

  if (requestedMode === "bm25") {
    oppHits = bm25OppHits.slice(0, limit);
    sigHits = bm25SigHits.slice(0, limit);
  } else if (requestedMode === "semantic") {
    oppHits = vectorOppHits.slice(0, limit).map((v) => ({
      item: v.item,
      score: v.score,
      matchedTerms: [],
      retrievalMethod: "semantic_vector",
    }));
    sigHits = vectorSigHits.slice(0, limit).map((v) => ({
      item: v.item,
      score: v.score,
      matchedTerms: [],
      retrievalMethod: "semantic_vector",
    }));
  } else {
    const tFuseStart = performance.now();
    const fusedOpps = fuseWithRRF(
      bm25OppHits.map((h) => ({ id: h.item.id, item: h.item, score: h.score, matchedTerms: h.matchedTerms })),
      vectorOppHits,
      60
    );
    const fusedSigs = fuseWithRRF(
      bm25SigHits.map((h) => ({ id: h.item.id, item: h.item, score: h.score, matchedTerms: h.matchedTerms })),
      vectorSigHits,
      60
    );
    stages.push({
      stage: "fusion_rrf",
      durationMs: Number((performance.now() - tFuseStart).toFixed(2)),
      candidateCount: fusedOpps.length + fusedSigs.length,
      notes: `Reciprocal Rank Fusion (k=60) merged ${fusedOpps.length} opportunities and ${fusedSigs.length} signals.`,
    });

    if (requestedMode === "graph_rag") {
      const tGraphStart = performance.now();
      const graphOut = await executeGraphRagExpansion({
        query: cleanQuery,
        opportunities: filteredOpps,
        signals: filteredSigs,
        store,
        maxHops: 2,
      });
      graphRagTrace = graphOut.trace;

      const fusedOppMap = new Map(fusedOpps.map((c) => [c.id, c]));
      for (const [oppId, boost] of graphOut.opportunityBoosts.entries()) {
        const opp = oppById.get(oppId);
        if (!opp) continue;
        const existing = fusedOppMap.get(oppId);
        if (existing) {
          existing.rrfScore = Number((existing.rrfScore + boost).toFixed(6));
        } else {
          fusedOpps.push({
            id: opp.id,
            item: opp,
            rrfScore: boost,
            finalScore: boost,
            bm25Rank: null,
            bm25Score: 0,
            vectorRank: null,
            vectorScore: 0,
            matchedTerms: [],
          });
        }
      }
      fusedOpps.sort((a, b) => b.rrfScore - a.rrfScore);

      const fusedSigMap = new Map(fusedSigs.map((c) => [c.id, c]));
      for (const [sigId, boost] of graphOut.signalBoosts.entries()) {
        const sig = sigById.get(sigId);
        if (!sig) continue;
        const existing = fusedSigMap.get(sigId);
        if (existing) {
          existing.rrfScore = Number((existing.rrfScore + boost).toFixed(6));
        } else {
          fusedSigs.push({
            id: sig.id,
            item: sig,
            rrfScore: boost,
            finalScore: boost,
            bm25Rank: null,
            bm25Score: 0,
            vectorRank: null,
            vectorScore: 0,
            matchedTerms: [],
          });
        }
      }
      fusedSigs.sort((a, b) => b.rrfScore - a.rrfScore);

      oppHits = fusedOpps.slice(0, limit).map((c) => {
        if (c.bestChunk) bestChunkByDocId.set(c.id, c.bestChunk);
        return {
          item: c.item,
          score: c.rrfScore,
          matchedTerms: c.matchedTerms,
          retrievalMethod: "graph_rag_multi_hop",
        };
      });
      sigHits = fusedSigs.slice(0, limit).map((c) => {
        if (c.bestChunk) bestChunkByDocId.set(c.id, c.bestChunk);
        return {
          item: c.item,
          score: c.rrfScore,
          matchedTerms: c.matchedTerms,
          retrievalMethod: "graph_rag_multi_hop",
        };
      });

      stages.push({
        stage: "graph_rag_traversal",
        durationMs: Number((performance.now() - tGraphStart).toFixed(2)),
        candidateCount: graphOut.trace.paths.length,
        notes: `Linked ${graphOut.trace.linkedEntities.length} entities, traversed ${graphOut.trace.paths.length} bounded paths (${graphOut.trace.verifiedEdgeCount} verified edges, ${graphOut.trace.hypotheses.length} hypotheses).`,
      });
    } else if (requestedMode === "hybrid_reranked") {
      const tRerankStart = performance.now();
      const rerankedOpps = rerankCandidates(
        cleanQuery,
        fusedOpps,
        (opp) => ({
          title: `${opp.title} ${opp.organization ?? ""}`,
          geography: opp.geography,
          category: opp.category,
          tags: [...opp.domains, ...(opp.domainTags ?? []), opp.remoteAvailability ?? ""],
          isExpired: Boolean(opp.isExpired),
          evidenceQuality: opp.scores.evidenceQuality,
        }),
        limit
      );
      const rerankedSigs = rerankCandidates(
        cleanQuery,
        fusedSigs,
        (sig) => ({
          title: sig.title,
          geography: sig.geography,
          category: sig.signalType,
          tags: [sig.domain, ...sig.tags],
          isExpired: false,
          evidenceQuality: sig.evidenceQuality ?? 75,
        }),
        limit
      );

      const topRerank = rerankedOpps[0]?.finalScore ?? 0;
      const filteredRerankedOpps = rerankedOpps.filter((c, idx) => {
        if (idx === 0) return true;
        if (c.bm25Rank !== null && c.vectorRank !== null) {
          return c.finalScore >= topRerank * 0.45;
        }
        if (c.bm25Rank !== null) {
          return c.bm25Score >= 0.9 && c.finalScore >= topRerank * 0.50;
        }
        return c.vectorRank !== null && c.vectorRank <= 3 && c.vectorScore >= minVectorSimilarity;
      });
      const topSigRerank = rerankedSigs[0]?.finalScore ?? 0;
      const filteredRerankedSigs = rerankedSigs.filter((c, idx) => {
        if (idx === 0) return true;
        if (c.bm25Rank !== null && c.vectorRank !== null) {
          return c.finalScore >= topSigRerank * 0.45;
        }
        if (c.bm25Rank !== null) {
          return c.bm25Score >= 0.9 && c.finalScore >= topSigRerank * 0.50;
        }
        return c.vectorRank !== null && c.vectorRank <= 3 && c.vectorScore >= minVectorSimilarity;
      });

      oppHits = filteredRerankedOpps.map((c) => {
        if (c.bestChunk) bestChunkByDocId.set(c.id, c.bestChunk);
        return {
          item: c.item,
          score: c.finalScore,
          matchedTerms: c.matchedTerms,
          retrievalMethod: "hybrid_reranked",
        };
      });
      sigHits = filteredRerankedSigs.map((c) => {
        if (c.bestChunk) bestChunkByDocId.set(c.id, c.bestChunk);
        return {
          item: c.item,
          score: c.finalScore,
          matchedTerms: c.matchedTerms,
          retrievalMethod: "hybrid_reranked",
        };
      });

      stages.push({
        stage: "reranking",
        durationMs: Number((performance.now() - tRerankStart).toFixed(2)),
        candidateCount: oppHits.length + sigHits.length,
        notes: "Applied deterministic title/metadata coverage, consensus, freshness, and quality reranking.",
      });
    } else {
      oppHits = fusedOpps.slice(0, limit).map((c) => {
        if (c.bestChunk) bestChunkByDocId.set(c.id, c.bestChunk);
        return {
          item: c.item,
          score: c.rrfScore,
          matchedTerms: c.matchedTerms,
          retrievalMethod: "hybrid_rrf",
        };
      });
      sigHits = fusedSigs.slice(0, limit).map((c) => {
        if (c.bestChunk) bestChunkByDocId.set(c.id, c.bestChunk);
        return {
          item: c.item,
          score: c.rrfScore,
          matchedTerms: c.matchedTerms,
          retrievalMethod: "hybrid_rrf",
        };
      });
    }
  }

  // Historical precedents (explicitly labeled as historical context, not live search)
  const historyRanker = new BM25Ranker(
    RAW_HISTORICAL_EVENTS.filter((h) =>
      !params.domain || params.domain === "All" ? true : h.domain === params.domain
    ).map((h) => ({
      id: h.id,
      item: h,
      titleText: h.title,
      tagsText: `${h.domain} ${h.category}`,
      bodyText: `${h.description} ${h.impact} ${h.recurringPattern}`,
    }))
  );
  const histHits = historyRanker.search(cleanQuery, 2, 0.4);

  const histContext =
    histHits.length > 0
      ? histHits
        .map((h) => `${h.item.year}: ${h.item.title} — ${h.item.impact}`)
        .join("\n\n")
      : "No directly matching historical precedent in the curated 10-year archive for this query.";

  const totalMatches = oppHits.length + sigHits.length;

  // Build evidence excerpts & traceable sources ONLY from genuinely matched items
  const evidenceExcerpts: ResearchEvidenceExcerpt[] = [];
  const sourceMap = new Map<string, { title: string; url: string }>();

  for (const hit of oppHits) {
    const opp = hit.item;
    const matchedChunk = bestChunkByDocId.get(opp.id) ?? chunkOpportunity(opp)[0];
    const url = opp.originalSourceUrl ?? opp.evidence.supportingSources[0]?.url ?? "";
    const excerpt = opp.evidenceExcerpts?.[0] ?? opp.summary.slice(0, 260);
    if (url) {
      sourceMap.set(url, {
        title: `${opp.sourceName ?? opp.organization ?? "Source"}: ${opp.title}`,
        url,
      });
    }
    evidenceExcerpts.push({
      id: opp.id,
      chunkId: matchedChunk?.chunkId,
      section: matchedChunk?.section ?? "overview",
      kind: "opportunity",
      title: opp.title,
      url,
      sourceName: opp.sourceName ?? opp.organization ?? "VANTAGE",
      excerpt,
      freshness: (opp.freshnessStatus ?? (opp.isSampleData ? "demo" : "live")) as DataFreshness,
      relevanceScore: hit.score,
      deadline: opp.deadline ?? null,
    });
  }

  for (const hit of sigHits) {
    const sig = hit.item;
    const matchedChunk = bestChunkByDocId.get(sig.id) ?? chunkSignal(sig)[0];
    if (sig.sourceUrl) {
      sourceMap.set(sig.sourceUrl, {
        title: `${sig.sourceName}: ${sig.title}`,
        url: sig.sourceUrl,
      });
    }
    evidenceExcerpts.push({
      id: sig.id,
      chunkId: matchedChunk?.chunkId,
      section: matchedChunk?.section ?? "overview",
      kind: "signal",
      title: sig.title,
      url: sig.sourceUrl,
      sourceName: sig.sourceName,
      excerpt: sig.evidenceExcerpts?.[0] ?? sig.summary.slice(0, 260),
      freshness: (sig.freshnessStatus ?? (sig.isSampleData ? "demo" : "live")) as DataFreshness,
      relevanceScore: hit.score,
    });
  }

  // 4. Evidence-Grounded Claim Synthesis (with deterministic extractive fallback)
  const tSynthStart = performance.now();
  const groundedInputs: GroundedChunkInput[] = evidenceExcerpts.slice(0, 6).map((ex) => ({
    chunkId: ex.chunkId ?? `${ex.id}#overview`,
    docId: ex.id,
    title: ex.title,
    sourceName: ex.sourceName,
    url: ex.url,
    excerpt: ex.excerpt,
  }));

  const synthResult = await synthesizeGroundedClaims(cleanQuery, groundedInputs, {
    enableGemini: params.enableGemini ?? true,
  });
  if (synthResult.fallbackDisclosure) {
    disclosures.add(synthResult.fallbackDisclosure);
  }
  stages.push({
    stage: "grounded_synthesis",
    durationMs: Number((performance.now() - tSynthStart).toFixed(2)),
    candidateCount: synthResult.claims.length,
    notes:
      synthResult.synthesisMode === "abstained"
        ? "Abstained from generating claims due to insufficient evidence."
        : `Synthesized ${synthResult.claims.length} verified claim(s) via ${synthResult.synthesisMode}.`,
  });

  const matchedOpportunities = oppHits.map((hit) => ({
    id: hit.item.id,
    title: hit.item.title,
    organization: hit.item.organization ?? "Unspecified",
    category: hit.item.category,
    url: hit.item.originalSourceUrl ?? hit.item.evidence.supportingSources[0]?.url ?? "",
    deadline: hit.item.deadline ?? null,
    freshness: (hit.item.freshnessStatus ?? (hit.item.isSampleData ? "demo" : "live")) as DataFreshness,
    relevanceScore: hit.score,
    opportunityScore: hit.item.scores.totalOpportunityScore,
  }));

  const currentSignals = sigHits.map(
    (hit) =>
      `[${hit.item.domain} • ${hit.item.sourceName} • ${hit.item.publishedAt}] ${hit.item.title}: ${hit.item.summary}`
  );

  // Determine evidence status transparently without fabricating fallback results
  let evidenceStatus: ResearchReport["evidenceStatus"] = "insufficient";
  let retrievalModeLabel: ResearchReport["retrievalMode"] = "insufficient_evidence";
  let confidence: ResearchReport["confidence"] = "Insufficient";
  let missingEvidenceNote: string | undefined;

  if (!hasLiveCorpus && !useDemoFallback) {
    missingEvidenceNote =
      "Live intelligence store is currently empty. Trigger live ingestion sync (/api/ingestion/run) to index real-world opportunities and signals before querying.";
  } else if (totalMatches === 0) {
    missingEvidenceNote = `No ingested opportunities or signals matched "${cleanQuery}" above the relevance threshold. Try broader keywords, remove domain/geography filters, or sync additional sources.`;
  } else if (totalMatches >= 3 && oppHits.length >= 1) {
    evidenceStatus = "grounded";
    retrievalModeLabel = requestedMode;
    confidence = oppHits.length >= 2 || sigHits.length >= 2 ? "High" : "Medium";
  } else {
    evidenceStatus = "partial";
    retrievalModeLabel = requestedMode;
    confidence = "Low";
    missingEvidenceNote =
      "Partial evidence retrieved (fewer than 3 matching records). Verify gaps directly at source URLs before acting.";
  }

  // Only attach cross-domain heuristic when grounded; clearly labeled
  const domainA: DomainType =
    params.domain && params.domain !== "All" ? params.domain : "Artificial Intelligence";
  const domainB: DomainType =
    domainA === "Artificial Intelligence" ? "Competitions & Grants" : "Artificial Intelligence";
  const intersection = await analyzeDomainIntersection(domainA, domainB, {
    store,
  });

  const crossDomainConnections =
    totalMatches > 0
      ? [
        `Cross-domain lens (${intersection.domainA} × ${intersection.domainB} — ${intersection.evidenceTier ?? "Heuristic"}):`,
        `• Need: ${intersection.emergingUnmetNeed}`,
        `• Validation experiment: ${intersection.cheapTestExperiment}`,
      ]
      : [
        "Cross-domain synthesis withheld because insufficient matching primary evidence was retrieved for this query.",
      ];

  const scenarios =
    totalMatches > 0
      ? [
        `Retrieved ${oppHits.length} opportunity record(s) and ${sigHits.length} signal(s) via ${requestedMode} retrieval.`,
        ...(oppHits[0]?.item.deadline
          ? [`Nearest tracked deadline: ${oppHits[0].item.deadline} (${oppHits[0].item.title}).`]
          : ["No fixed closing deadline detected among top retrieved matches."]),
      ]
      : [
        "No scenario projections generated: insufficient retrieved evidence for this query.",
      ];

  const executionTrace: ResearchExecutionTrace = {
    retrievalMode: requestedMode,
    embeddingProvider,
    embeddingSpace,
    embeddingDimension,
    vectorBackend,
    synthesisMode: synthResult.synthesisMode,
    fallbackDisclosure:
      disclosures.size > 0 ? Array.from(disclosures).join(" ") : undefined,
    totalLatencyMs: Number((performance.now() - totalStartMs).toFixed(2)),
    cacheStats: {
      hits: cacheHits,
      misses: cacheMisses,
      redisCacheHit: false,
      cacheBackend: cache.getBackendKind(),
    },
    costEstimate: {
      embeddingTokens,
      llmInputTokens: synthResult.llmInputTokens,
      llmOutputTokens: synthResult.llmOutputTokens,
      estimatedUsd: Number((embeddingUsd + synthResult.estimatedUsd).toFixed(8)),
    },
    stages,
  };

  const finalReport: ResearchReport = {
    id: `rep-${Date.now()}`,
    query: cleanQuery,
    title: `Evidence-Grounded Intelligence Report: ${cleanQuery}`,
    domain: params.domain ?? "All",
    historicalContext: histContext,
    currentSignals,
    matchedOpportunities,
    claims: synthResult.claims,
    evidenceExcerpts,
    evidenceStatus,
    retrievalMode: retrievalModeLabel,
    executionTrace,
    graphRagTrace,
    graphHypotheses: graphRagTrace?.hypotheses,
    missingEvidenceNote,
    crossDomainConnections:
      graphRagTrace && graphRagTrace.hypotheses.length > 0
        ? [
          ...graphRagTrace.hypotheses.map(
            (h) => `[${h.verificationStatus === "verified_evidence" ? "Verified Path" : "Hypothesis"}] ${h.title}: ${h.reasoning}`
          ),
          ...crossDomainConnections,
        ]
        : crossDomainConnections,
    scenarios,
    sources: Array.from(sourceMap.values()),
    generatedAt: new Date().toISOString(),
    confidence,
    isDemo: !hasLiveCorpus && useDemoFallback,
  };

  recordRetrievalMetric(executionTrace.totalLatencyMs, requestedMode);

  if (queryCacheKey && finalReport.evidenceStatus !== "insufficient") {
    await cache.setJson(queryCacheKey, finalReport, 300);
  }

  return finalReport;
}

/**
 * Returns curated exploratory scenarios for a given topic or domain.
 */
export function getScenariosForTopic(
  topic?: string,
  domain?: DomainType
): FutureScenario[] {
  if (topic) {
    const matched = RAW_FUTURE_SCENARIOS.filter(
      (s) =>
        s.topic.toLowerCase().includes(topic.toLowerCase()) ||
        (domain && s.domain === domain)
    );
    if (matched.length > 0) return matched;
  }
  if (domain) {
    const matched = RAW_FUTURE_SCENARIOS.filter((s) => s.domain === domain);
    if (matched.length > 0) return matched;
  }
  return RAW_FUTURE_SCENARIOS;
}
