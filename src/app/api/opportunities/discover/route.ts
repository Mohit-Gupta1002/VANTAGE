import { NextRequest, NextResponse } from "next/server";
import { SEED_OPPORTUNITIES } from "@/lib/data/seed";
import { DEFAULT_USER_PROFILE } from "@/lib/data/profile";
import { calculatePersonalFit } from "@/lib/scoring";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import { getIntelligenceStore } from "@/lib/storage";
import { BM25Ranker } from "@/lib/research/bm25";
import type {
  DataFreshness,
  DomainType,
  OpportunityCategory,
  RemoteAvailability,
  UserProfile,
} from "@/types";

interface DiscoverRequestBody {
  category?: OpportunityCategory | "All";
  domain?: DomainType | "All";
  geography?: string;
  remoteAvailability?: RemoteAvailability | "All";
  timeHorizon?: string;
  minScore?: number;
  freshness?: DataFreshness | "all";
  includeExpired?: boolean;
  mode?: "live" | "demo" | "auto";
  query?: string;
  sortBy?: "opportunityScore" | "personalFitScore";
  userProfile?: UserProfile;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as DiscoverRequestBody;
    const {
      category,
      domain,
      geography,
      remoteAvailability,
      timeHorizon,
      minScore,
      freshness = "all",
      includeExpired = false,
      mode = "auto",
      query,
      sortBy = "opportunityScore",
      userProfile,
    } = body;

    const auth = verifyWorkstationAuthorization(request);
    const store = getIntelligenceStore();
    const [persistedOpps, stats, storedProfile] = await Promise.all([
      store.getOpportunities({ includeExpired, freshness }),
      store.getStats(),
      auth.authorized ? store.getUserProfile() : Promise.resolve(null),
    ]);

    const profile: UserProfile = userProfile || storedProfile || DEFAULT_USER_PROFILE;
    const hasLive = persistedOpps.length > 0 || stats.totalOpportunities > 0;
    const useDemo = mode === "demo" || (mode === "auto" && !hasLive);

    const sourcePool = useDemo ? SEED_OPPORTUNITIES : persistedOpps;

    let results = sourcePool.map((opp) => ({
      ...opp,
      personalFit: calculatePersonalFit(opp, profile),
    }));

    if (category && category !== "All") {
      results = results.filter((o) => o.category === category);
    }

    if (domain && domain !== "All") {
      results = results.filter((o) => o.domains.includes(domain));
    }

    if (geography && geography !== "All") {
      results = results.filter((o) =>
        o.geography.toLowerCase().includes(geography.toLowerCase())
      );
    }

    if (remoteAvailability && remoteAvailability !== "All") {
      results = results.filter((o) => (o.remoteAvailability ?? "unknown") === remoteAvailability);
    }

    if (timeHorizon && timeHorizon !== "All") {
      results = results.filter((o) => o.timeHorizon === timeHorizon);
    }

    if (typeof minScore === "number" && !Number.isNaN(minScore)) {
      results = results.filter((o) => o.scores.totalOpportunityScore >= minScore);
    }

    if (query && query.trim().length > 0) {
      const ranker = new BM25Ranker(
        results.map((opp) => ({
          id: opp.id,
          item: opp,
          titleText: `${opp.title} ${opp.organization ?? ""}`,
          tagsText: `${opp.domains.join(" ")} ${(opp.domainTags ?? []).join(" ")} ${opp.geography}`,
          bodyText: `${opp.summary} ${(opp.evidenceExcerpts ?? []).join(" ")}`,
        }))
      );
      results = ranker.search(query.trim(), results.length, 0.25).map((h) => h.item);
    } else if (sortBy === "personalFitScore") {
      results.sort(
        (a, b) => (b.personalFit?.personalFitScore ?? 0) - (a.personalFit?.personalFitScore ?? 0)
      );
    } else {
      results.sort((a, b) => b.scores.totalOpportunityScore - a.scores.totalOpportunityScore);
    }

    return NextResponse.json({
      dataMode: useDemo ? "demo" : "live",
      lastSyncedAt: stats.lastSuccessfulSyncAt,
      storageStats: stats,
      total: results.length,
      opportunities: results,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to discover opportunities: ${message}` },
      { status: 500 }
    );
  }
}
