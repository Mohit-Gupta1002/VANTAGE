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
    queryDetails,
  };
}
