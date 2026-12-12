import { NextRequest, NextResponse } from "next/server";
import { executeResearchQuery } from "@/lib/research";
import { checkRateLimit, getClientIdentifier } from "@/lib/security/auth";
import { sanitizeExternalText } from "@/lib/security/sanitize";
import type { DomainType, OpportunityCategory, RemoteAvailability, RetrievalMode } from "@/types";

const ALLOWED_RETRIEVAL_MODES = new Set<RetrievalMode>([
  "bm25",
  "semantic",
  "hybrid_rrf",
  "hybrid_reranked",
]);

interface ResearchRequestBody {
  query?: string;
  domain?: DomainType | "All";
  category?: OpportunityCategory | "All";
  geography?: string;
  remoteAvailability?: RemoteAvailability | "All";
  includeExpired?: boolean;
  includeDemoFallback?: boolean;
  deepSynthesize?: boolean;
  retrievalMode?: RetrievalMode;
  enableGemini?: boolean;
}

export async function POST(request: NextRequest) {
  try {
    const rate = checkRateLimit(`research:${getClientIdentifier(request)}`, 30, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded for research queries. Try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
      );
    }

    const body = (await request.json().catch(() => null)) as ResearchRequestBody | null;
    const rawQuery = body?.query?.trim() ?? "";
    const query = sanitizeExternalText(rawQuery, 300);

    if (!query || query.length < 2) {
      return NextResponse.json(
        { error: "Query parameter is required (minimum 2 characters)" },
        { status: 400 }
      );
    }

    const retrievalMode: RetrievalMode =
      body?.retrievalMode && ALLOWED_RETRIEVAL_MODES.has(body.retrievalMode)
        ? body.retrievalMode
        : "hybrid_reranked";

    const report = await executeResearchQuery({
      query,
      domain: body?.domain,
      category: body?.category,
      geography: body?.geography,
      remoteAvailability: body?.remoteAvailability,
      includeExpired: Boolean(body?.includeExpired),
      includeDemoFallback: body?.includeDemoFallback ?? true,
      deepSynthesize: Boolean(body?.deepSynthesize),
      retrievalMode,
      enableGemini: body?.enableGemini ?? true,
    });

    return NextResponse.json({ report });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to execute research synthesis: ${message}` },
      { status: 500 }
    );
  }
}
