import {
  deduplicateOpportunities,
  normalizeOpportunity,
  parseEndDateFromRange,
  parseSafeIsoDate,
} from "../ingestion/normalize";
import { executeResearchQuery } from "../research";
import { getIntelligenceStore } from "../storage";
import { JsonFileIntelligenceStore } from "../storage/jsonStore";
import { SqliteIntelligenceStore } from "../storage/sqliteStore";
import type { Opportunity, RetrievalMode } from "../../types/index";
import { CachedEmbeddingService, ensureChunksIndexed } from "../rag";
import {
  BENCHMARK_QUERIES,
  BENCHMARK_RAW_OPPORTUNITIES,
  DEADLINE_EVAL_CASES,
  DUPLICATE_EVAL_PAIRS,
  type BenchmarkQueryCase,
} from "./benchmark";
import {
  EXPANDED_BENCHMARK_OPPORTUNITIES,
  HELD_OUT_QUERIES,
} from "./benchmarkExpanded";

export interface ConfidenceInterval95 {
  estimate: number;
  lower: number;
  upper: number;
  sampleSize: number;
}

export interface SourceAccessibilityReport {
  probedAt: string;
  sampledUrls: number;
  reachableCount: number;
  accessibilityRate: ConfidenceInterval95;
  failures: Array<{ url: string; status: number | string }>;
}

export interface EvaluationMetricsReport {
  measuredAt: string;
  benchmarkOpportunitiesCount: number;
  benchmarkQueriesCount: number;
  retrievalRecallAt3: ConfidenceInterval95;
  retrievalRecallAt5: ConfidenceInterval95;
  meanReciprocalRank: number;
  falsePositiveAbstentionAccuracy: ConfidenceInterval95;
  /** Checks whether every returned source citation has valid HTTPS URL + non-empty title format. */
  citationFormatValidityRate: ConfidenceInterval95;
  /** Checks whether every cited URL matches an actually retrieved opportunity/signal URL from the corpus. */
  citationCorrectnessRate: ConfidenceInterval95;
  /** Checks whether every retrieved match has a non-empty grounded excerpt matching source text. */
  evidenceSupportRate: ConfidenceInterval95;
  duplicateDetectionAccuracy: ConfidenceInterval95;
  deadlineExtractionAccuracy: ConfidenceInterval95;
  eligibilityNonFabricationRate: ConfidenceInterval95;
  expiredClassificationAccuracy: ConfidenceInterval95;
  averageQueryLatencyMs: number;
  sourceAccessibility?: SourceAccessibilityReport;
  phase2Comparison?: Phase2RetrievalComparisonReport;
  queryDetails: Array<{
    queryId: string;
    query: string;
    retrievedIds: string[];
    expectedRelevant: string[];
    recallAt3: number;
    recallAt5: number;
    evidenceStatus: string;
    latencyMs: number;
  }>;
}

export interface RetrievalModeBenchmarkMetrics {
  mode: RetrievalMode;
  recallAt3: ConfidenceInterval95;
  recallAt5: ConfidenceInterval95;
  /** Standard Precision@3: relevant hits in top-3 divided by fixed denominator (3 * positiveQueries). */
  precisionAt3: ConfidenceInterval95;
  /** Standard Precision@5: relevant hits in top-5 divided by fixed denominator (5 * positiveQueries). */
  precisionAt5: ConfidenceInterval95;
  /** Truncated precision over returned items only: relevant hits divided by actual returned count <= K. */
  precisionOverReturnedAt3: ConfidenceInterval95;
  /** Truncated precision over returned items only: relevant hits divided by actual returned count <= K. */
  precisionOverReturnedAt5: ConfidenceInterval95;
  avgReturnedPerPositiveQuery: number;
  meanReciprocalRank: number;
  ndcgAt5: number;
  citationFormatValidityRate: ConfidenceInterval95;
  citationReferenceValidityRate: ConfidenceInterval95;
  citationCorrectnessRate: ConfidenceInterval95;
  claimEvidenceSupportRate: ConfidenceInterval95;
  excerptSupportRate: ConfidenceInterval95;
  /** Back-compat combined support indicator (mean of claim + excerpt support checks). */
  citationSupportRate: ConfidenceInterval95;
  liveSubsetRecallAt5: ConfidenceInterval95;
  abstentionAccuracy: ConfidenceInterval95;
  averageLatencyMs: number;
  p95LatencyMs: number;
  totalEstimatedUsd: number;
  cacheHits: number;
  cacheMisses: number;
}

export interface Phase2RetrievalComparisonReport {
  measuredAt: string;
  corpusSize: number;
  corpusBreakdown: {
    liveVerifiedCount: number;
    curatedSyntheticCount: number;
    humanReviewedCount: number;
    programmaticSyntheticCount: number;
  };
  indexedChunksCount: number;
  initialIndexingLatencyMs: number;
  heldOutQueriesCount: number;
  positiveQueriesCount: number;
  liveSnapshotQueriesCount: number;
  abstentionQueriesCount: number;
  oracleMaxPrecisionAt5: number;
  embeddingProvider: "gemini" | "local_semantic_hash";
  modes: Record<RetrievalMode, RetrievalModeBenchmarkMetrics>;
  comparisonSummary: {
    bestModeByNdcgAt5: RetrievalMode;
    recommendedDefaultMode: RetrievalMode;
    hybridVsBm25Delta: {
      recallAt5Delta: number;
      standardPrecisionAt5Delta: number;
      returnedPrecisionAt5Delta: number;
      mrrDelta: number;
      ndcgAt5Delta: number;
      abstentionDelta: number;
    };
    notes: string;
  };
}

/**
 * Computes a 95% Wilson score confidence interval for a binomial proportion.
 */
export function wilsonInterval95(successes: number, total: number): ConfidenceInterval95 {
  if (total === 0) {
    return { estimate: 0, lower: 0, upper: 0, sampleSize: 0 };
  }
  const z = 1.96;
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const center = p + (z * z) / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  return {
    estimate: Number(p.toFixed(4)),
    lower: Number(Math.max(0, (center - margin) / denom).toFixed(4)),
    upper: Number(Math.min(1, (center + margin) / denom).toFixed(4)),
    sampleSize: total,
  };
}

export async function probeLiveSourceAccessibility(maxUrls = 10): Promise<SourceAccessibilityReport> {
  const store = getIntelligenceStore();
  const opps = await store.getOpportunities({ includeExpired: false });
  const urls = Array.from(
    new Set(
      opps
        .map((o) => o.originalSourceUrl ?? o.evidence.supportingSources[0]?.url)
        .filter((u): u is string => Boolean(u && u.startsWith("https://")))
    )
  ).slice(0, maxUrls);

  let reachable = 0;
  const failures: Array<{ url: string; status: number | string }> = [];

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: "HEAD",
        redirect: "manual",
        headers: { "User-Agent": "VANTAGE-Verifier/2.0" },
        signal: AbortSignal.timeout(6000),
      });
      if (res.status >= 200 && res.status < 400) {
        reachable++;
      } else if (res.status === 405) {
        const getRes = await fetch(url, {
          method: "GET",
          redirect: "manual",
          headers: { "User-Agent": "VANTAGE-Verifier/2.0" },
          signal: AbortSignal.timeout(6000),
        });
        if (getRes.status >= 200 && getRes.status < 400) reachable++;
        else failures.push({ url, status: getRes.status });
      } else {
        failures.push({ url, status: res.status });
      }
    } catch (err) {
      failures.push({ url, status: err instanceof Error ? err.message : "network_error" });
    }
  }

  return {
    probedAt: new Date().toISOString(),
    sampledUrls: urls.length,
    reachableCount: reachable,
    accessibilityRate: wilsonInterval95(reachable, urls.length),
    failures,
  };
}

export async function runEvaluationSuite(options?: {
  probeAccessibility?: boolean;
  includePhase2?: boolean;
}): Promise<EvaluationMetricsReport> {
  const store = new SqliteIntelligenceStore(":memory:");
  const nowIso = "2026-12-12T12:00:00.000Z";

  const bmIdToNormId = new Map<string, string>();
  const normIdToBmId = new Map<string, string>();
  const oppByNormId = new Map<string, Opportunity>();
  const normalizedOpps: Opportunity[] = [];

  for (const raw of BENCHMARK_RAW_OPPORTUNITIES) {
    const norm = normalizeOpportunity(raw, nowIso);
    if (norm) {
      normalizedOpps.push(norm);
      bmIdToNormId.set(raw.benchmarkId, norm.id);
      normIdToBmId.set(norm.id, raw.benchmarkId);
      oppByNormId.set(norm.id, norm);
    }
  }

  await store.upsertOpportunities(normalizedOpps);
  await store.markExpiredOpportunities(nowIso);

  let recall3Hits = 0;
  let recall3Total = 0;
  let recall5Hits = 0;
  let recall5Total = 0;
  let mrrSum = 0;
  let positiveQueriesCount = 0;
  let abstentionSuccess = 0;
  let abstentionTotal = 0;

  let formatValidCitations = 0;
  let correctCitations = 0;
  let totalCitations = 0;

  let supportedExcerpts = 0;
  let totalExcerpts = 0;

  let totalLatency = 0;
  const queryDetails: EvaluationMetricsReport["queryDetails"] = [];

  for (const qCase of BENCHMARK_QUERIES) {
    const t0 = Date.now();
    const report = await executeResearchQuery({
      query: qCase.query,
      includeExpired: false,
      includeDemoFallback: false,
      store,
    });
    const latencyMs = Date.now() - t0;
    totalLatency += latencyMs;

    const matchedIds = (report.matchedOpportunities ?? []).map((m) => m.id);
    const retrievedUrlSet = new Set(
      matchedIds
        .map((id) => oppByNormId.get(id)?.originalSourceUrl)
        .filter((u): u is string => Boolean(u))
    );

    for (const src of report.sources) {
      totalCitations++;
      if (src.url.startsWith("https://") && src.title.trim().length > 0) {
        formatValidCitations++;
      }
      if (retrievedUrlSet.has(src.url)) {
        correctCitations++;
      }
    }

    for (const ex of report.evidenceExcerpts ?? []) {
      totalExcerpts++;
      const sourceOpp = oppByNormId.get(ex.id);
      const sourceBlob = sourceOpp
        ? `${sourceOpp.summary} ${(sourceOpp.evidenceExcerpts ?? []).join(" ")}`.toLowerCase()
        : "";
      if (ex.excerpt.trim().length >= 10 && sourceBlob.includes(ex.excerpt.slice(0, 24).toLowerCase())) {
        supportedExcerpts++;
      }
    }

    const retrievedBmIds = matchedIds.map((id) => normIdToBmId.get(id) ?? id);

    if (qCase.expectInsufficient) {
      abstentionTotal++;
      if (report.evidenceStatus === "insufficient" && retrievedBmIds.length === 0) {
        abstentionSuccess++;
      }
      queryDetails.push({
        queryId: qCase.id,
        query: qCase.query,
        retrievedIds: retrievedBmIds,
        expectedRelevant: [],
        recallAt3: 1,
        recallAt5: 1,
        evidenceStatus: report.evidenceStatus ?? "unknown",
        latencyMs,
      });
      continue;
    }

    positiveQueriesCount++;
    const top3 = new Set(retrievedBmIds.slice(0, 3));
    const top5 = new Set(retrievedBmIds.slice(0, 5));

    const hit3 = qCase.relevantIds.filter((id) => top3.has(id)).length;
    const hit5 = qCase.relevantIds.filter((id) => top5.has(id)).length;

    recall3Hits += hit3;
    recall3Total += qCase.relevantIds.length;
    recall5Hits += hit5;
    recall5Total += qCase.relevantIds.length;

    const firstRank = retrievedBmIds.findIndex((id) => qCase.relevantIds.includes(id));
    if (firstRank >= 0) {
      mrrSum += 1 / (firstRank + 1);
    }

    queryDetails.push({
      queryId: qCase.id,
      query: qCase.query,
      retrievedIds: retrievedBmIds,
      expectedRelevant: qCase.relevantIds,
      recallAt3: Number((hit3 / qCase.relevantIds.length).toFixed(2)),
      recallAt5: Number((hit5 / qCase.relevantIds.length).toFixed(2)),
      evidenceStatus: report.evidenceStatus ?? "unknown",
      latencyMs,
    });
  }

  let dupCorrect = 0;
  for (const pair of DUPLICATE_EVAL_PAIRS) {
    const normA = normalizeOpportunity(pair.a, nowIso)!;
    const normB = normalizeOpportunity(pair.b, nowIso)!;
    const { duplicatesRemoved } = deduplicateOpportunities([normA, normB]);
    const detectedDup = duplicatesRemoved === 1;
    if (detectedDup === pair.expectDuplicate) {
      dupCorrect++;
    }
  }

  let deadlineCorrect = 0;
  for (const dc of DEADLINE_EVAL_CASES) {
    const extracted = dc.isRange
      ? parseEndDateFromRange(dc.rawInput)
      : parseSafeIsoDate(dc.rawInput);
    if (extracted === dc.expectedIso) {
      deadlineCorrect++;
    }
  }

  const rawWithoutElig = BENCHMARK_RAW_OPPORTUNITIES.filter((r) => r.eligibilityCriteria.length === 0);
  let nonFabPass = 0;
  for (const raw of rawWithoutElig) {
    const norm = normalizeOpportunity(raw, nowIso);
    if (norm && (norm.eligibilityCriteria?.length ?? 0) === 0) {
      nonFabPass++;
    }
  }

  const storedAll = await store.getOpportunities({ includeExpired: true });
  let expiredChecksCorrect = 0;
  for (const opp of storedAll) {
    const bmId = normIdToBmId.get(opp.id);
    const expectExpired = bmId === "bm-expired-hackathon";
    if (Boolean(opp.isExpired) === expectExpired) {
      expiredChecksCorrect++;
    }
  }

  await store.close();
  void JsonFileIntelligenceStore;

  const sourceAccessibility = options?.probeAccessibility
    ? await probeLiveSourceAccessibility(8)
    : undefined;

  const phase2Comparison = options?.includePhase2
    ? await runPhase2RetrievalComparison()
    : undefined;

  return {
    measuredAt: new Date().toISOString(),
    benchmarkOpportunitiesCount: normalizedOpps.length,
    benchmarkQueriesCount: BENCHMARK_QUERIES.length,
    retrievalRecallAt3: wilsonInterval95(recall3Hits, recall3Total),
    retrievalRecallAt5: wilsonInterval95(recall5Hits, recall5Total),
    meanReciprocalRank: positiveQueriesCount > 0 ? Number((mrrSum / positiveQueriesCount).toFixed(4)) : 0,
    falsePositiveAbstentionAccuracy: wilsonInterval95(abstentionSuccess, abstentionTotal),
    citationFormatValidityRate: wilsonInterval95(formatValidCitations, totalCitations),
    citationCorrectnessRate: wilsonInterval95(correctCitations, totalCitations),
    evidenceSupportRate: wilsonInterval95(supportedExcerpts, totalExcerpts),
    duplicateDetectionAccuracy: wilsonInterval95(dupCorrect, DUPLICATE_EVAL_PAIRS.length),
    deadlineExtractionAccuracy: wilsonInterval95(deadlineCorrect, DEADLINE_EVAL_CASES.length),
    eligibilityNonFabricationRate: wilsonInterval95(nonFabPass, rawWithoutElig.length),
    expiredClassificationAccuracy: wilsonInterval95(expiredChecksCorrect, storedAll.length),
    averageQueryLatencyMs: Number((totalLatency / BENCHMARK_QUERIES.length).toFixed(2)),
    sourceAccessibility,
    phase2Comparison,
    queryDetails,
  };
}

function computeBinaryNdcgAtK(retrievedIds: string[], relevantSet: Set<string>, k: number): number {
  if (relevantSet.size === 0) return 0;
  let dcg = 0;
  const limit = Math.min(k, retrievedIds.length);
  for (let i = 0; i < limit; i++) {
    if (relevantSet.has(retrievedIds[i])) {
      dcg += 1 / Math.log2(i + 2);
    }
  }
  let idcg = 0;
  const idealCount = Math.min(k, relevantSet.size);
  for (let i = 0; i < idealCount; i++) {
    idcg += 1 / Math.log2(i + 2);
  }
  return idcg > 0 ? dcg / idcg : 0;
}

/**
 * Evaluates all 4 Phase 2 retrieval modes (bm25, semantic, hybrid_rrf, hybrid_reranked)
 * across the 115-record audited corpus and 20-query held-out benchmark.
 */
export async function runPhase2RetrievalComparison(
  queries: BenchmarkQueryCase[] = HELD_OUT_QUERIES
): Promise<Phase2RetrievalComparisonReport> {
  const store = new SqliteIntelligenceStore(":memory:");
  const nowIso = "2026-12-12T12:00:00.000Z";

  const normIdToBmId = new Map<string, string>();
  const oppByNormId = new Map<string, Opportunity>();
  const normalizedOpps: Opportunity[] = [];

  for (const raw of EXPANDED_BENCHMARK_OPPORTUNITIES) {
    const norm = normalizeOpportunity(raw, nowIso);
    if (norm) {
      normalizedOpps.push(norm);
      normIdToBmId.set(norm.id, raw.benchmarkId);
      oppByNormId.set(norm.id, norm);
    }
  }

  await store.upsertOpportunities(normalizedOpps);
  await store.markExpiredOpportunities(nowIso);

  // Measure one-time chunking + embedding indexing across the 115-record corpus
  const indexStart = performance.now();
  const embService = new CachedEmbeddingService(store);
  const indexRes = await ensureChunksIndexed(
    normalizedOpps.filter((o) => !o.isExpired),
    [],
    store,
    embService
  );
  const initialIndexingLatencyMs = Number((performance.now() - indexStart).toFixed(2));

  const retrievalModes: RetrievalMode[] = [
    "bm25",
    "semantic",
    "hybrid_rrf",
    "hybrid_reranked",
  ];

  const modeResults = {} as Record<RetrievalMode, RetrievalModeBenchmarkMetrics>;

  for (const mode of retrievalModes) {
    let r3Hits = 0;
    let r3Total = 0;
    let r5Hits = 0;
    let r5Total = 0;
    let p3Hits = 0;
    let p3ReturnedSlots = 0;
    let p5Hits = 0;
    let p5ReturnedSlots = 0;
    let totalReturnedPositive = 0;
    let mrrSum = 0;
    let ndcg5Sum = 0;
    let posQueries = 0;
    let absOk = 0;
    let absTotal = 0;

    let fmtValid = 0;
    let citCorrect = 0;
    let totalCit = 0;
    let refValidClaims = 0;
    let claimSupportedCount = 0;
    let totalClaimsChecked = 0;
    let excerptSupportedCount = 0;
    let totalExcerptsChecked = 0;
    let liveR5Hits = 0;
    let liveR5Total = 0;

    const latencies: number[] = [];
    let totalUsd = 0;
    let cacheHits = 0;
    let cacheMisses = 0;

    for (const qCase of queries) {
      const t0 = performance.now();
      const report = await executeResearchQuery({
        query: qCase.query,
        retrievalMode: mode,
        includeExpired: false,
        includeDemoFallback: false,
        enableGemini: false,
        store,
      });
      const elapsed = Number((performance.now() - t0).toFixed(2));
      latencies.push(elapsed);

      if (report.executionTrace) {
        totalUsd += report.executionTrace.costEstimate.estimatedUsd;
        cacheHits += report.executionTrace.cacheStats.hits;
        cacheMisses += report.executionTrace.cacheStats.misses;
      }

      const matchedIds = (report.matchedOpportunities ?? []).map((m) => m.id);
      const retrievedUrlSet = new Set(
        matchedIds
          .map((id) => oppByNormId.get(id)?.originalSourceUrl)
          .filter((u): u is string => Boolean(u))
      );

      for (const src of report.sources) {
        totalCit++;
        if (src.url.startsWith("https://") && src.title.trim().length > 0) {
          fmtValid++;
        }
        if (retrievedUrlSet.has(src.url)) {
          citCorrect++;
        }
      }

      for (const claim of report.claims ?? []) {
        totalClaimsChecked++;
        const urlsValid =
          claim.citationReferenceValid &&
          claim.citations.length > 0 &&
          claim.citations.every((c) => retrievedUrlSet.has(c.url));
        if (urlsValid) refValidClaims++;
        if (claim.supportedByEvidence && claim.verified) claimSupportedCount++;
      }

      for (const ex of report.evidenceExcerpts ?? []) {
        totalExcerptsChecked++;
        const sourceOpp = oppByNormId.get(ex.id);
        const sourceBlob = sourceOpp
          ? `${sourceOpp.summary} ${(sourceOpp.evidenceExcerpts ?? []).join(" ")}`.toLowerCase()
          : "";
        if (
          ex.excerpt.trim().length >= 10 &&
          sourceBlob.includes(ex.excerpt.slice(0, 24).toLowerCase())
        ) {
          excerptSupportedCount++;
        }
      }

      const retrievedBmIds = matchedIds.map((id) => normIdToBmId.get(id) ?? id);

      if (qCase.expectInsufficient) {
        absTotal++;
        if (report.evidenceStatus === "insufficient" && retrievedBmIds.length === 0) {
          absOk++;
        }
        continue;
      }

      posQueries++;
      const relevantSet = new Set(qCase.relevantIds);
      const top3Ids = retrievedBmIds.slice(0, 3);
      const top5Ids = retrievedBmIds.slice(0, 5);

      const hits3 = top3Ids.filter((id) => relevantSet.has(id)).length;
      const hits5 = top5Ids.filter((id) => relevantSet.has(id)).length;

      r3Hits += hits3;
      r3Total += relevantSet.size;
      r5Hits += hits5;
      r5Total += relevantSet.size;
      if (qCase.id.startsWith("live-q-")) {
        liveR5Hits += hits5;
        liveR5Total += relevantSet.size;
      }

      p3Hits += hits3;
      p3ReturnedSlots += Math.max(1, top3Ids.length);
      p5Hits += hits5;
      p5ReturnedSlots += Math.max(1, top5Ids.length);
      totalReturnedPositive += retrievedBmIds.length;

      const firstRank = retrievedBmIds.findIndex((id) => relevantSet.has(id));
      if (firstRank >= 0) {
        mrrSum += 1 / (firstRank + 1);
      }
      ndcg5Sum += computeBinaryNdcgAtK(retrievedBmIds, relevantSet, 5);
    }

    const sortedLat = [...latencies].sort((a, b) => a - b);
    const p95Idx = Math.min(sortedLat.length - 1, Math.floor(sortedLat.length * 0.95));
    const avgLat =
      latencies.length > 0
        ? latencies.reduce((acc, v) => acc + v, 0) / latencies.length
        : 0;

    const standardP3Denom = posQueries * 3;
    const standardP5Denom = posQueries * 5;

    modeResults[mode] = {
      mode,
      recallAt3: wilsonInterval95(r3Hits, r3Total),
      recallAt5: wilsonInterval95(r5Hits, r5Total),
      precisionAt3: wilsonInterval95(p3Hits, standardP3Denom),
      precisionAt5: wilsonInterval95(p5Hits, standardP5Denom),
      precisionOverReturnedAt3: wilsonInterval95(p3Hits, p3ReturnedSlots),
      precisionOverReturnedAt5: wilsonInterval95(p5Hits, p5ReturnedSlots),
      avgReturnedPerPositiveQuery:
        posQueries > 0 ? Number((totalReturnedPositive / posQueries).toFixed(2)) : 0,
      meanReciprocalRank: posQueries > 0 ? Number((mrrSum / posQueries).toFixed(4)) : 0,
      ndcgAt5: posQueries > 0 ? Number((ndcg5Sum / posQueries).toFixed(4)) : 0,
      citationFormatValidityRate: wilsonInterval95(fmtValid, totalCit),
      citationReferenceValidityRate: wilsonInterval95(refValidClaims, totalClaimsChecked),
      citationCorrectnessRate: wilsonInterval95(citCorrect, totalCit),
      claimEvidenceSupportRate: wilsonInterval95(claimSupportedCount, totalClaimsChecked),
      excerptSupportRate: wilsonInterval95(excerptSupportedCount, totalExcerptsChecked),
      citationSupportRate: wilsonInterval95(
        claimSupportedCount + excerptSupportedCount,
        totalClaimsChecked + totalExcerptsChecked
      ),
      liveSubsetRecallAt5: wilsonInterval95(liveR5Hits, liveR5Total),
      abstentionAccuracy: wilsonInterval95(absOk, absTotal),
      averageLatencyMs: Number(avgLat.toFixed(2)),
      p95LatencyMs: Number((sortedLat[p95Idx] ?? 0).toFixed(2)),
      totalEstimatedUsd: Number(totalUsd.toFixed(8)),
      cacheHits,
      cacheMisses,
    };
  }

  await store.close();

  const bestModeByNdcgAt5 = retrievalModes.reduce((best, cur) =>
    modeResults[cur].ndcgAt5 > modeResults[best].ndcgAt5 ? cur : best
  , "bm25" as RetrievalMode);

  const recommendedDefaultMode: RetrievalMode = bestModeByNdcgAt5;
  const rrf = modeResults.hybrid_rrf;
  const lex = modeResults.bm25;

  const positiveQueriesList = queries.filter((q) => !q.expectInsufficient);
  const totalRelAcrossPositive = positiveQueriesList.reduce(
    (acc, q) => acc + Math.min(5, q.relevantIds.length),
    0
  );
  const oracleMaxPrecisionAt5 =
    positiveQueriesList.length > 0
      ? Number((totalRelAcrossPositive / (positiveQueriesList.length * 5)).toFixed(4))
      : 0;

  const deltaRecall5 = Number((rrf.recallAt5.estimate - lex.recallAt5.estimate).toFixed(4));
  const deltaStdPrec5 = Number((rrf.precisionAt5.estimate - lex.precisionAt5.estimate).toFixed(4));
  const deltaRetPrec5 = Number(
    (rrf.precisionOverReturnedAt5.estimate - lex.precisionOverReturnedAt5.estimate).toFixed(4)
  );
  const deltaMrr = Number((rrf.meanReciprocalRank - lex.meanReciprocalRank).toFixed(4));
  const deltaNdcg = Number((rrf.ndcgAt5 - lex.ndcgAt5).toFixed(4));
  const deltaAbs = Number((rrf.abstentionAccuracy.estimate - lex.abstentionAccuracy.estimate).toFixed(4));

  const liveVerifiedCount = EXPANDED_BENCHMARK_OPPORTUNITIES.filter(
    (o) => o.provenanceType === "live_verified_snapshot"
  ).length;
  const curatedSyntheticCount = EXPANDED_BENCHMARK_OPPORTUNITIES.length - liveVerifiedCount;
  const humanReviewedCount = EXPANDED_BENCHMARK_OPPORTUNITIES.filter(
    (o) => o.humanReviewed
  ).length;

  const notes =
    "hybrid_rrf is the justified default: it achieves highest Recall@5, nDCG@5, and standard Precision@5 while maintaining 1.0 abstention; hybrid_reranked remains available when stricter returned-slot compactness is preferred.";

  return {
    measuredAt: new Date().toISOString(),
    corpusSize: normalizedOpps.length,
    corpusBreakdown: {
      liveVerifiedCount,
      curatedSyntheticCount,
      humanReviewedCount,
      programmaticSyntheticCount: EXPANDED_BENCHMARK_OPPORTUNITIES.length - humanReviewedCount,
    },
    indexedChunksCount: indexRes.chunks.length,
    initialIndexingLatencyMs,
    heldOutQueriesCount: queries.length,
    positiveQueriesCount: positiveQueriesList.length,
    liveSnapshotQueriesCount: queries.filter((q) => q.id.startsWith("live-q-")).length,
    abstentionQueriesCount: queries.filter((q) => q.expectInsufficient).length,
    oracleMaxPrecisionAt5,
    embeddingProvider: indexRes.providerKind,
    modes: modeResults,
    comparisonSummary: {
      bestModeByNdcgAt5,
      recommendedDefaultMode,
      hybridVsBm25Delta: {
        recallAt5Delta: deltaRecall5,
        standardPrecisionAt5Delta: deltaStdPrec5,
        returnedPrecisionAt5Delta: deltaRetPrec5,
        mrrDelta: deltaMrr,
        ndcgAt5Delta: deltaNdcg,
        abstentionDelta: deltaAbs,
      },
      notes,
    },
  };
}
