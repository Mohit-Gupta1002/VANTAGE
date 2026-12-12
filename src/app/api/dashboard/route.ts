import { NextRequest, NextResponse } from "next/server";
import {
  RAW_FUTURE_SCENARIOS,
  RAW_INTERSECTIONS,
  RAW_SIGNALS,
  SEED_OPPORTUNITIES,
} from "@/lib/data/seed";
import { DEFAULT_USER_PROFILE } from "@/lib/data/profile";
import { getAllSourceHealth } from "@/lib/ingestion";
import { calculatePersonalFit } from "@/lib/scoring";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import { getIntelligenceStore } from "@/lib/storage";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const requestedMode = searchParams.get("mode") ?? "auto";
    const auth = verifyWorkstationAuthorization(request);

    const store = getIntelligenceStore();
    const [persistedOpps, persistedSignals, stats, sourceHealth, storedProfile] = await Promise.all([
      store.getOpportunities({ includeExpired: false }),
      store.getSignals(),
      store.getStats(),
      getAllSourceHealth(store),
      auth.authorized ? store.getUserProfile() : Promise.resolve(null),
    ]);

    const profile = storedProfile ?? DEFAULT_USER_PROFILE;
    const hasLive = persistedOpps.length > 0 || persistedSignals.length > 0;
    const useDemo = requestedMode === "demo" || (requestedMode === "auto" && !hasLive);

    const activeSignals = useDemo ? RAW_SIGNALS : persistedSignals;
    const activeOpportunities = (useDemo ? SEED_OPPORTUNITIES : persistedOpps).map((opp) => ({
      ...opp,
      personalFit: calculatePersonalFit(opp, profile),
    }));

    activeOpportunities.sort((a, b) => {
      const scoreA = a.scores.totalOpportunityScore * 0.6 + (a.personalFit?.personalFitScore ?? 50) * 0.4;
      const scoreB = b.scores.totalOpportunityScore * 0.6 + (b.personalFit?.personalFitScore ?? 50) * 0.4;
      return scoreB - scoreA;
    });

    const topOpps = activeOpportunities.slice(0, 3);
    const dataMode = useDemo ? "demo" : stats.liveOpportunities > 0 ? "live" : "cached";

    const dailyBriefing = {
      date: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      headline: useDemo
        ? "Demonstration Intelligence Dataset (Sync Live Sources for Real-Time Data)"
        : `Live Intelligence Brief: ${persistedOpps.length} Active Opportunities & ${persistedSignals.length} Signals Indexed`,
      summary: useDemo
        ? "Showing curated demonstration opportunities and signals. Click 'Sync Live Sources' to ingest real opportunities from Devpost, Grants.gov, Confs.tech, Remotive, Arbeitnow, arXiv, Hugging Face, and Hacker News."
        : `Persisted in ${stats.backend.toUpperCase()} store across ${sourceHealth.filter((s) => s.status === "healthy").length}/${sourceHealth.length} healthy public sources. Last synced: ${stats.lastSuccessfulSyncAt ?? "Just now"}.`,
      signalCount: activeSignals.length,
      highConvictionCount: activeOpportunities.filter((o) => o.scores.totalOpportunityScore >= 75).length,
      actionItemsCount: topOpps.length,
      scenarioCount: RAW_FUTURE_SCENARIOS.length,
    };

    const actionQueue = topOpps.map((opp, idx) => ({
      id: `act-${opp.id}`,
      priority: idx === 0 && opp.deadline ? "Urgent" : idx === 0 ? "High" : "Strategic",
      title: opp.title,
      description: opp.personalFit?.recommendedNextStep ?? opp.recommendedAction.immediateNextStep,
      opportunityId: opp.id,
      deadline: opp.deadline ? `Due ${opp.deadline}` : "No fixed deadline",
      status: opp.status === "discovered" ? "Pending" : "In Progress",
    }));

    return NextResponse.json({
      dataMode,
      authenticated: auth.authorized,
      authRequired: auth.authRequired,
      lastSyncedAt: stats.lastSuccessfulSyncAt,
      storageStats: {
        ...stats,
        location: auth.authorized ? stats.location : "server-local",
      },
      sourceHealthSummary: {
        total: sourceHealth.length,
        healthy: sourceHealth.filter((s) => s.status === "healthy").length,
        degraded: sourceHealth.filter((s) => s.status === "degraded").length,
        failing: sourceHealth.filter((s) => s.status === "failing").length,
      },
      dailyBriefing,
      emergingSignals: activeSignals.slice(0, 6),
      recommendedOpportunities: topOpps,
      featuredIntersections: RAW_INTERSECTIONS.slice(0, 2),
      actionQueue,
      profileSummary: auth.authorized
        ? {
            name: profile.name,
            role: profile.role,
            availableHours: profile.availableHours,
            capitalRange: profile.capitalRange,
          }
        : {
            name: "Workstation Locked",
            role: "Authenticate to load personal profile",
            availableHours: null,
            capitalRange: null,
          },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to load dashboard: ${message}` },
      { status: 500 }
    );
  }
}
