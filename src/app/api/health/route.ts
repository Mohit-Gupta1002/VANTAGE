import { NextResponse } from "next/server";
import { getVantageCache } from "@/lib/cache/redisCache";
import { getTelemetrySnapshot } from "@/lib/observability/telemetry";
import { getIntelligenceStore } from "@/lib/storage";

export async function GET() {
  const store = getIntelligenceStore();
  const cache = getVantageCache();
  let dbHealthy = false;
  let totalOpportunities = 0;

  try {
    const stats = await store.getStats();
    dbHealthy = true;
    totalOpportunities = stats.totalOpportunities;
  } catch {
    dbHealthy = false;
  }

  const telemetry = getTelemetrySnapshot(store);
  const status = dbHealthy ? "healthy" : "degraded";

  return NextResponse.json(
    {
      status,
      ready: dbHealthy,
      timestamp: new Date().toISOString(),
      uptimeSeconds: telemetry.processUptimeSeconds,
      storage: {
        backend: store.backend,
        healthy: dbHealthy,
        totalOpportunities,
      },
      cache: {
        backend: cache.getBackendKind(),
        hitRate: telemetry.cacheHitRate,
      },
      aiModelRouting: {
        geminiConfigured: Boolean(
          process.env.GEMINI_API_KEY?.trim() && !process.env.GEMINI_API_KEY.includes("your_")
        ),
        offlineFallbackReady: true,
      },
    },
    { status: dbHealthy ? 200 : 503 }
  );
}
