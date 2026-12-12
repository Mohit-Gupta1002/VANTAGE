import { NextRequest, NextResponse } from "next/server";
import { getAllSourceHealth, SOURCE_REGISTRY } from "@/lib/ingestion";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import { getIntelligenceStore } from "@/lib/storage";

export async function GET(request: NextRequest) {
  try {
    const auth = verifyWorkstationAuthorization(request);
    const store = getIntelligenceStore();
    const [storageStats, sources, recentRuns] = await Promise.all([
      store.getStats(),
      getAllSourceHealth(store),
      store.getIngestionHistory(10),
    ]);

    return NextResponse.json({
      registryCount: SOURCE_REGISTRY.length,
      storageStats: {
        ...storageStats,
        location: auth.authorized ? storageStats.location : "server-local",
      },
      sources,
      recentRuns,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to fetch ingestion status: ${message}` },
      { status: 500 }
    );
  }
}
