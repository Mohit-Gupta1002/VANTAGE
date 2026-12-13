import { NextRequest, NextResponse } from "next/server";
import { RAW_SIGNALS } from "@/lib/data/seed";
import { getIntelligenceStore } from "@/lib/storage";
import type { DataFreshness, DomainType } from "@/types";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const domain = searchParams.get("domain") as DomainType | null;
    const geography = searchParams.get("geography");
    const signalType = searchParams.get("signalType");
    const minEvidence = searchParams.get("minEvidenceQuality");
    const freshness = searchParams.get("freshness") as DataFreshness | "all" | null;
    const mode = searchParams.get("mode") ?? "auto";
    const query = searchParams.get("q")?.toLowerCase();

    const store = getIntelligenceStore();
    const [persistedSignals, stats] = await Promise.all([
      store.getSignals({ freshness: freshness ?? "all" }),
      store.getStats(),
    ]);

    const hasLive = persistedSignals.length > 0;
    const useDemo = mode === "demo" || (mode === "auto" && !hasLive);
    let signals = useDemo ? [...RAW_SIGNALS] : [...persistedSignals];

    if (domain && domain !== ("All" as DomainType)) {
      signals = signals.filter((s) => s.domain === domain);
    }

    if (geography && geography !== "All") {
      signals = signals.filter((s) =>
        s.geography.toLowerCase().includes(geography.toLowerCase())
      );
    }

    if (signalType && signalType !== "All") {
      signals = signals.filter((s) => s.signalType === signalType);
    }

    if (minEvidence) {
      const min = parseInt(minEvidence, 10);
      if (!Number.isNaN(min)) {
        signals = signals.filter((s) => s.evidenceQuality >= min);
      }
    }

    if (query) {
      signals = signals.filter(
        (s) =>
          s.title.toLowerCase().includes(query) ||
          s.summary.toLowerCase().includes(query) ||
          s.whyItMatters.toLowerCase().includes(query) ||
          s.tags.some((t) => t.toLowerCase().includes(query))
      );
    }

    const basePool = useDemo ? RAW_SIGNALS : persistedSignals;

    return NextResponse.json({
      dataMode: useDemo ? "demo" : "live",
      lastSyncedAt: stats.lastSuccessfulSyncAt,
      total: signals.length,
      signals,
      domainsAvailable: Array.from(new Set(basePool.map((s) => s.domain))),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to retrieve signals: ${message}` },
      { status: 500 }
    );
  }
}
