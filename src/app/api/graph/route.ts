import { NextRequest, NextResponse } from "next/server";
import { syncKnowledgeGraphFromStore, traverseBoundedPaths } from "@/lib/graph/traversal";
import { SEED_OPPORTUNITIES, RAW_SIGNALS } from "@/lib/data/seed";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import { getIntelligenceStore } from "@/lib/storage";
import type { KgEntityType } from "@/types";

export async function GET(request: NextRequest) {
  const store = getIntelligenceStore();
  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q")?.trim() ?? "";
  const entityType = searchParams.get("entityType") as KgEntityType | null;
  const focusEntityId = searchParams.get("entityId")?.trim() ?? "";
  const verifiedOnly = searchParams.get("verifiedOnly") === "true";

  const statsCheck = await store.listKgEntities({ limit: 1 });
  if (statsCheck.length === 0) {
    const persistedOpps = await store.getOpportunities({ includeExpired: false });
    const persistedSigs = await store.getSignals();
    await syncKnowledgeGraphFromStore(store, {
      opportunities: persistedOpps.length > 0 ? persistedOpps : SEED_OPPORTUNITIES,
      signals: persistedSigs.length > 0 ? persistedSigs : RAW_SIGNALS,
    });
  }

  const queryTerms = query
    .toLowerCase()
    .split(/[^a-z0-9_+.-]+/)
    .filter((t) => t.length >= 2);

  const subgraph = await store.queryKgSubgraph({
    seedEntityIds: focusEntityId ? [focusEntityId] : undefined,
    queryTerms: queryTerms.length > 0 ? queryTerms : undefined,
    entityType: entityType ?? undefined,
    maxHops: 2,
    maxNodes: 120,
    maxEdges: 250,
    verifiedOnly,
  });

  const paths = traverseBoundedPaths({
    seedEntityIds: subgraph.seedEntityIds.slice(0, 4),
    entities: subgraph.entities,
    edges: subgraph.edges,
    maxHops: 2,
    maxPaths: 12,
  });

  return NextResponse.json({
    totalEntities: subgraph.totalEntities,
    totalEdges: subgraph.totalEdges,
    entities: subgraph.entities,
    edges: subgraph.edges,
    paths,
    verifiedEdgesCount: subgraph.edges.filter((e) => e.verificationStatus === "verified_evidence").length,
    inferredEdgesCount: subgraph.edges.filter((e) => e.verificationStatus === "inferred_hypothesis").length,
  });
}

export async function POST(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to rebuild knowledge graph." },
      { status: 401 }
    );
  }

  const store = getIntelligenceStore();
  const persistedOpps = await store.getOpportunities({ includeExpired: false });
  const persistedSigs = await store.getSignals();
  const outcome = await syncKnowledgeGraphFromStore(store, {
    opportunities: persistedOpps.length > 0 ? persistedOpps : SEED_OPPORTUNITIES,
    signals: persistedSigs.length > 0 ? persistedSigs : RAW_SIGNALS,
  });
  return NextResponse.json({ rebuilt: true, ...outcome });
}
