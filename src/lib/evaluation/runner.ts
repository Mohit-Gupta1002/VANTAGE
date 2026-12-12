import {
  deduplicateOpportunities,
  normalizeOpportunity,
  parseEndDateFromRange,
  parseSafeIsoDate,
} from "../ingestion/normalize";
import { executeResearchQuery } from "../research";
import { JsonFileIntelligenceStore } from "../storage/jsonStore";
import { SqliteIntelligenceStore } from "../storage/sqliteStore";
import type { Opportunity } from "../../types/index";
import {
  BENCHMARK_QUERIES,
  BENCHMARK_RAW_OPPORTUNITIES,
  DEADLINE_EVAL_CASES,
  DUPLICATE_EVAL_PAIRS,
} from "./benchmark";

export interface ConfidenceInterval95 {
  estimate: number;
  lower: number;
  upper: number;
  sampleSize: number;
}

export interface EvaluationMetricsReport {
  measuredAt: string;
  benchmarkOpportunitiesCount: number;
  benchmarkQueriesCount: number;
  retrievalRecallAt3: ConfidenceInterval95;
  retrievalRecallAt5: ConfidenceInterval95;
  meanReciprocalRank: number;
  falsePositiveAbstentionAccuracy: ConfidenceInterval95;
  sourceCitationValidityRate: ConfidenceInterval95;
  duplicateDetectionAccuracy: ConfidenceInterval95;
  deadlineExtractionAccuracy: ConfidenceInterval95;
  eligibilityNonFabricationRate: ConfidenceInterval95;
  expiredClassificationAccuracy: ConfidenceInterval95;
  averageQueryLatencyMs: number;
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

export async function runEvaluationSuite(): Promise<EvaluationMetricsReport> {
  const store = new SqliteIntelligenceStore(":memory:");
  const nowIso = "2026-12-12T12:00:00.000Z";

  // Map benchmarkId <-> deterministic normalized ID
  const bmIdToNormId = new Map<string, string>();
  const normIdToBmId = new Map<string, string>();
  const normalizedOpps: Opportunity[] = [];

  for (const raw of BENCHMARK_RAW_OPPORTUNITIES) {
    const norm = normalizeOpportunity(raw, nowIso);
    if (norm) {
      normalizedOpps.push(norm);
      bmIdToNormId.set(raw.benchmarkId, norm.id);
      normIdToBmId.set(norm.id, raw.benchmarkId);
    }
  }

  await store.upsertOpportunities(normalizedOpps);
  await store.markExpiredOpportunities(nowIso);

  // 1. Retrieval Recall@3, Recall@5, MRR, Abstention, Citation Validity, Query Latency
  let recall3Hits = 0;
  let recall3Total = 0;
  let recall5Hits = 0;
  let recall5Total = 0;
  let mrrSum = 0;
  let positiveQueriesCount = 0;
  let abstentionSuccess = 0;
  let abstentionTotal = 0;
  let validCitations = 0;
  let totalCitations = 0;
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

    const retrievedBmIds = (report.matchedOpportunities ?? []).map(
      (m) => normIdToBmId.get(m.id) ?? m.id
    );

    for (const src of report.sources) {
      totalCitations++;
      if (src.url.startsWith("https://") && src.title.length > 0) {
        validCitations++;
      }
    }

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

  // 2. Duplicate Detection Accuracy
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

  // 3. Deadline Extraction Accuracy
  let deadlineCorrect = 0;
  for (const dc of DEADLINE_EVAL_CASES) {
    const extracted = dc.isRange
      ? parseEndDateFromRange(dc.rawInput)
      : parseSafeIsoDate(dc.rawInput);
    if (extracted === dc.expectedIso) {
      deadlineCorrect++;
    }
  }

  // 4. Eligibility Non-Fabrication (items with [] raw eligibility must stay [])
  const rawWithoutElig = BENCHMARK_RAW_OPPORTUNITIES.filter((r) => r.eligibilityCriteria.length === 0);
  let nonFabPass = 0;
  for (const raw of rawWithoutElig) {
    const norm = normalizeOpportunity(raw, nowIso);
    if (norm && (norm.eligibilityCriteria?.length ?? 0) === 0) {
      nonFabPass++;
    }
  }

  // 5. Expired vs Active classification accuracy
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
  // Quick verification of JsonFileIntelligenceStore constructor reference (keeps typecheck clean)
  void JsonFileIntelligenceStore;

  return {
    measuredAt: new Date().toISOString(),
    benchmarkOpportunitiesCount: normalizedOpps.length,
    benchmarkQueriesCount: BENCHMARK_QUERIES.length,
    retrievalRecallAt3: wilsonInterval95(recall3Hits, recall3Total),
    retrievalRecallAt5: wilsonInterval95(recall5Hits, recall5Total),
    meanReciprocalRank: positiveQueriesCount > 0 ? Number((mrrSum / positiveQueriesCount).toFixed(4)) : 0,
    falsePositiveAbstentionAccuracy: wilsonInterval95(abstentionSuccess, abstentionTotal),
    sourceCitationValidityRate: wilsonInterval95(validCitations, totalCitations),
    duplicateDetectionAccuracy: wilsonInterval95(dupCorrect, DUPLICATE_EVAL_PAIRS.length),
    deadlineExtractionAccuracy: wilsonInterval95(deadlineCorrect, DEADLINE_EVAL_CASES.length),
    eligibilityNonFabricationRate: wilsonInterval95(nonFabPass, rawWithoutElig.length),
    expiredClassificationAccuracy: wilsonInterval95(expiredChecksCorrect, storedAll.length),
    averageQueryLatencyMs: Number((totalLatency / BENCHMARK_QUERIES.length).toFixed(2)),
    queryDetails,
  };
}
