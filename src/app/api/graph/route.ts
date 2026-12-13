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

  let entities = await store.listKgEntities({
    entityType: entityType ?? undefined,
    query: query || undefined,
    limit: 120,
  });

  if (entities.length === 0) {
    const persistedOpps = await store.getOpportunities({ includeExpired: false });
    const persistedSigs = await store.getSignals();
    await syncKnowledgeGraphFromStore(store, {
      opportunities: persistedOpps.length > 0 ? persistedOpps : SEED_OPPORTUNITIES,
      signals: persistedSigs.length > 0 ? persistedSigs : RAW_SIGNALS,
    });
    entities = await store.listKgEntities({
      entityType: entityType ?? undefined,
      query: query || undefined,
      limit: 120,
    });
  }

  const allEntities = await store.listKgEntities({ limit: 400 });
  const edges = await store.listKgEdges({
    entityId: focusEntityId || undefined,
    limit: 250,
  });

  const seedIds = focusEntityId
    ? [focusEntityId]
    : entities.slice(0, 4).map((e) => e.id);

  const paths = traverseBoundedPaths({
    seedEntityIds: seedIds,
    entities: allEntities,
    edges,
    maxHops: 2,
    maxPaths: 12,
  });

  return NextResponse.json({
    totalEntities: allEntities.length,
    totalEdges: edges.length,
    entities,
    edges: edges.slice(0, 120),
    paths,
    verifiedEdgesCount: edges.filter((e) => e.verificationStatus === "verified_evidence").length,
    inferredEdgesCount: edges.filter((e) => e.verificationStatus === "inferred_hypothesis").length,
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
