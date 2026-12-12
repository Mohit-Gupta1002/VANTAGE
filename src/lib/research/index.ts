import type {
  DataFreshness,
  DomainType,
  FutureScenario,
  IntelligenceSignal,
  Opportunity,
  OpportunityCategory,
  RemoteAvailability,
  ResearchEvidenceExcerpt,
  ResearchReport,
} from "../../types/index";
import {
  RAW_FUTURE_SCENARIOS,
  RAW_HISTORICAL_EVENTS,
  RAW_SIGNALS,
  SEED_OPPORTUNITIES,
} from "../data/seed";
import { getIntelligenceStore, type IntelligenceStore } from "../storage";
import { BM25Ranker } from "./bm25";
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
  store?: IntelligenceStore;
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
 * Evidence-grounded intelligence query engine.
 * Retrieves from persisted live/cached opportunities & signals via BM25 ranking.
 * Never invents fallback matches or presents predefined scenarios as live AI research.
 */
export async function executeResearchQuery(
  params: ResearchQueryParams
): Promise<ResearchReport> {
  const store = params.store ?? getIntelligenceStore();
  const cleanQuery = params.query.trim();
  const filter: RetrievalFilter = {
    domain: params.domain,
    category: params.category,
    geography: params.geography,
    remoteAvailability: params.remoteAvailability,
    includeExpired: params.includeExpired ?? false,
    limit: 6,
  };

  const persistedOpps = await store.getOpportunities({ includeExpired: filter.includeExpired });
  const persistedSignals = await store.getSignals();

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

  const retriever = new LexicalBM25Retriever(oppCorpus, sigCorpus);
  const [oppHits, sigHits] = await Promise.all([
    retriever.retrieveOpportunities(cleanQuery, filter),
    retriever.retrieveSignals(cleanQuery, filter),
  ]);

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
    const url = opp.originalSourceUrl ?? opp.evidence.supportingSources[0]?.url ?? "";
    const excerpt =
      opp.evidenceExcerpts?.[0] ?? opp.summary.slice(0, 260);
    if (url) {
      sourceMap.set(url, {
        title: `${opp.sourceName ?? opp.organization ?? "Source"}: ${opp.title}`,
        url,
      });
    }
    evidenceExcerpts.push({
      id: opp.id,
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
    if (sig.sourceUrl) {
      sourceMap.set(sig.sourceUrl, {
        title: `${sig.sourceName}: ${sig.title}`,
        url: sig.sourceUrl,
      });
    }
    evidenceExcerpts.push({
      id: sig.id,
      kind: "signal",
      title: sig.title,
      url: sig.sourceUrl,
      sourceName: sig.sourceName,
      excerpt: sig.evidenceExcerpts?.[0] ?? sig.summary.slice(0, 260),
      freshness: (sig.freshnessStatus ?? (sig.isSampleData ? "demo" : "live")) as DataFreshness,
      relevanceScore: hit.score,
    });
  }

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
  let retrievalMode: ResearchReport["retrievalMode"] = "insufficient_evidence";
  let confidence: ResearchReport["confidence"] = "Insufficient";
  let missingEvidenceNote: string | undefined;

  if (!hasLiveCorpus && !useDemoFallback) {
    missingEvidenceNote =
      "Live intelligence store is currently empty. Trigger live ingestion sync (/api/ingestion/run) to index real-world opportunities and signals before querying.";
  } else if (totalMatches === 0) {
    missingEvidenceNote = `No ingested opportunities or signals matched "${cleanQuery}" above the relevance threshold. Try broader keywords, remove domain/geography filters, or sync additional sources.`;
  } else if (totalMatches >= 3 && oppHits.length >= 1) {
    evidenceStatus = "grounded";
    retrievalMode = hasLiveCorpus ? "live_bm25" : "mixed_live_demo";
    confidence = oppHits.length >= 2 || sigHits.length >= 2 ? "High" : "Medium";
  } else {
    evidenceStatus = "partial";
    retrievalMode = hasLiveCorpus ? "live_bm25" : "mixed_live_demo";
    confidence = "Low";
    missingEvidenceNote =
      "Partial evidence retrieved (fewer than 3 matching records). Verify gaps directly at source URLs before acting.";
  }

  // Only attach cross-domain heuristic when requested or grounded; clearly labeled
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
          `Grounded retrieval returned ${oppHits.length} relevant opportunity record(s) and ${sigHits.length} signal(s) via BM25 lexical ranking.`,
          ...(oppHits[0]?.item.deadline
            ? [`Nearest tracked deadline: ${oppHits[0].item.deadline} (${oppHits[0].item.title}).`]
            : ["No fixed closing deadline detected among top retrieved matches."]),
        ]
      : [
          "No scenario projections generated: insufficient retrieved evidence for this query.",
        ];

  return {
    id: `rep-${Date.now()}`,
    query: cleanQuery,
    title: `Evidence-Grounded Intelligence Report: ${cleanQuery}`,
    domain: params.domain ?? "All",
    historicalContext: histContext,
    currentSignals,
    matchedOpportunities,
    evidenceExcerpts,
    evidenceStatus,
    retrievalMode,
    missingEvidenceNote,
    crossDomainConnections,
    scenarios,
    sources: Array.from(sourceMap.values()),
    generatedAt: new Date().toISOString(),
    confidence,
    isDemo: !hasLiveCorpus,
  };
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
