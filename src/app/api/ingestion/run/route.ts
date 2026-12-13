import { NextRequest, NextResponse } from "next/server";
import { getAllSourceHealth, runIngestionPipeline, SOURCE_REGISTRY } from "@/lib/ingestion";
import {
  checkRateLimit,
  getClientIdentifier,
  verifyIngestAuthorization,
} from "@/lib/security/auth";
import { getIntelligenceStore } from "@/lib/storage";

interface IngestionTriggerBody {
  sourceIds?: string[];
}

export async function POST(request: NextRequest) {
  try {
    const auth = verifyIngestAuthorization(request);
    if (!auth.authorized) {
      return NextResponse.json(
        { error: auth.reason ?? "Unauthorized ingestion trigger" },
        { status: 401 }
      );
    }

    const rate = checkRateLimit(`ingest:${getClientIdentifier(request)}`, 4, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: `Ingestion rate limit exceeded. Retry after ${rate.retryAfterSeconds}s.`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        }
      );
    }

    const body = (await request.json().catch(() => ({}))) as IngestionTriggerBody;
    let sourceIds: string[] | undefined;

    if (body.sourceIds !== undefined) {
      if (!Array.isArray(body.sourceIds) || !body.sourceIds.every((id) => typeof id === "string")) {
        return NextResponse.json(
          { error: "sourceIds must be an array of valid sourceId strings" },
          { status: 400 }
        );
      }
      const validIds = new Set(SOURCE_REGISTRY.map((s) => s.sourceId));
      const unknownIds = body.sourceIds.filter((id) => !validIds.has(id));
      if (unknownIds.length > 0) {
        return NextResponse.json(
          { error: `Unknown sourceIds: ${unknownIds.join(", ")}` },
          { status: 400 }
        );
      }
      sourceIds = body.sourceIds;
    }

    const store = getIntelligenceStore();
    const summary = await runIngestionPipeline({
      sourceIds,
      store,
      triggeredBy: "api",
    });

    const [stats, sources] = await Promise.all([
      store.getStats(),
      getAllSourceHealth(store),
    ]);

    return NextResponse.json({
      summary,
      storageStats: stats,
      sources,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Ingestion pipeline failed: ${message}` },
      { status: 500 }
    );
  }
}
