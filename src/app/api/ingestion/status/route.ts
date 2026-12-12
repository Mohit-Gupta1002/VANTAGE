import { NextResponse } from "next/server";
import { getAllSourceHealth, SOURCE_REGISTRY } from "@/lib/ingestion";
import { getIntelligenceStore } from "@/lib/storage";

export async function GET() {
  try {
    const store = getIntelligenceStore();
    const [storageStats, sources, recentRuns] = await Promise.all([
      store.getStats(),
      getAllSourceHealth(store),
      store.getIngestionHistory(10),
    ]);

    return NextResponse.json({
      registryCount: SOURCE_REGISTRY.length,
      storageStats,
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
