import crypto from "node:crypto";
import type {
  GraphPathStep,
  GraphRagHypothesis,
  GraphRagTrace,
  IntelligenceSignal,
  KgEdge,
  KgEntity,
  Opportunity,
} from "../../types/index";
import type { IntelligenceStore } from "../storage";
import { extractKnowledgeGraphFromRecords } from "./extractor";
import { linkQueryEntities, traverseBoundedPaths } from "./traversal";

export interface GraphRagExpansionResult {
  trace: GraphRagTrace;
  opportunityBoosts: Map<string, number>;
  signalBoosts: Map<string, number>;
}

/**
 * Graph-enhanced retrieval & multi-hop evidence reasoning:
 * 1. Links query terms to normalized Knowledge Graph entities.
 * 2. Executes bounded 2-hop traversal over persisted/extracted verified edges.
 * 3. Scores multi-hop candidate opportunities & signals strictly from traversed evidence paths.
 * 4. Builds transparent hypotheses separating verified edges from inferred multi-hop bridges.
 */
export async function executeGraphRagExpansion(params: {
  query: string;
  opportunities: Opportunity[];
  signals: IntelligenceSignal[];
  store: IntelligenceStore;
  maxHops?: number;
}): Promise<GraphRagExpansionResult> {
  const { query, opportunities, signals, store, maxHops = 2 } = params;

  const queryTerms = query
    .toLowerCase()
    .split(/[^a-z0-9_+.-]+/)
    .filter((t) => t.length >= 2);

  let subgraph = await store.queryKgSubgraph({
    queryTerms,
    maxHops,
    maxNodes: 200,
    maxEdges: 400,
  });

  // Extract deterministically if the active store/override slice has not yet populated KG tables
  const oppIds = new Set(opportunities.map((o) => o.id));
  const hasCoveredDocs = subgraph.edges.some((e) => e.sourceDocId && oppIds.has(e.sourceDocId));
  if (subgraph.totalEntities === 0 || (opportunities.length > 0 && !hasCoveredDocs)) {
    const extracted = extractKnowledgeGraphFromRecords(opportunities, signals, []);
    if (extracted.entities.length > 0) {
      await store.upsertKgEntities(extracted.entities);
    }
    if (extracted.edges.length > 0) {
      await store.upsertKgEdges(extracted.edges);
    }
    subgraph = await store.queryKgSubgraph({
      queryTerms,
      maxHops,
      maxNodes: 200,
      maxEdges: 400,
    });
  }

  const entities = subgraph.entities;
  const edges = subgraph.edges;

  const linked = linkQueryEntities(query, entities, 6);
  if (linked.length === 0) {
    return {
      trace: {
        linkedEntities: [],
        traversedHops: maxHops,
        verifiedEdgeCount: 0,
        inferredEdgeCount: 0,
        paths: [],
        hypotheses: [],
      },
      opportunityBoosts: new Map(),
      signalBoosts: new Map(),
    };
  }

  // Re-expand bounded subgraph specifically from top linked entities for multi-hop completeness
  const focusedSubgraph = await store.queryKgSubgraph({
    seedEntityIds: linked.map((e) => e.id),
    maxHops,
    maxNodes: 200,
    maxEdges: 400,
  });
  const focusedEntities = focusedSubgraph.entities.length > 0 ? focusedSubgraph.entities : entities;
  const focusedEdges = focusedSubgraph.edges.length > 0 ? focusedSubgraph.edges : edges;

  // Use global incident node degree from SQL/store to down-weight high-fanout hub nodes (e.g. geography:india)
  const degreeByEntity = new Map<string, number>(
    Object.entries(focusedSubgraph.degreeByEntity)
  );
  for (const e of focusedEdges) {
    if (!degreeByEntity.has(e.sourceEntityId)) {
      degreeByEntity.set(e.sourceEntityId, 1);
    }
    if (!degreeByEntity.has(e.targetEntityId)) {
      degreeByEntity.set(e.targetEntityId, 1);
    }
  }

  const paths = traverseBoundedPaths({
    seedEntityIds: linked.map((e) => e.id),
    entities: focusedEntities,
    edges: focusedEdges,
    maxHops,
    maxPaths: 14,
  });

  const edgeById = new Map<string, KgEdge>(focusedEdges.map((e) => [e.id, e]));
  const oppById = new Map(opportunities.map((o) => [o.id, o]));
  const oppIdByNormalizedTitle = new Map<string, string>(
    opportunities.map((o) => [o.title.toLowerCase(), o.id])
  );
  const sigById = new Map(signals.map((s) => [s.id, s]));

  const opportunityBoosts = new Map<string, number>();
  const signalBoosts = new Map<string, number>();
  const hypotheses: GraphRagHypothesis[] = [];
  const seenHypKeys = new Set<string>();

  let verifiedEdgeCount = 0;
  let inferredEdgeCount = 0;
  const countedEdges = new Set<string>();

  for (const path of paths) {
    if (path.length === 0) continue;

    const pathOppIds = new Set<string>();
    const pathSigIds = new Set<string>();
    const pathUrls = new Set<string>();

    for (const step of path) {
      if (!countedEdges.has(step.edgeId)) {
        countedEdges.add(step.edgeId);
        if (step.verificationStatus === "verified_evidence") verifiedEdgeCount += 1;
        else inferredEdgeCount += 1;
      }

      const edgeObj = edgeById.get(step.edgeId);
      if (edgeObj?.sourceDocId) {
        if (oppById.has(edgeObj.sourceDocId)) pathOppIds.add(edgeObj.sourceDocId);
        if (sigById.has(edgeObj.sourceDocId)) pathSigIds.add(edgeObj.sourceDocId);
      }
      if (step.toType === "opportunity") {
        const matchedOppId = oppIdByNormalizedTitle.get(step.toName.toLowerCase());
        if (matchedOppId) pathOppIds.add(matchedOppId);
      }
      if (step.sourceUrl) pathUrls.add(step.sourceUrl);
    }

    // Seed specificity: non-hub entities (regulations, programmes, technologies, skills) get higher weight
    // while keeping total RRF bonus bounded so verified BM25+Vector top hits are complemented, not drowned out.
    const seedStep = path[0];
    const seedDeg = Math.max(1, degreeByEntity.get(seedStep.fromEntityId) ?? 1);
    const seedIsHub = seedStep.fromType === "geography" || seedStep.fromType === "industry";
    const specificity = (seedIsHub ? 0.35 : 1.0) / Math.sqrt(Math.max(1, seedDeg / 2));
    const hopDecay = 1 / path.length;
    const verifiedRatio =
      path.filter((s) => s.verificationStatus === "verified_evidence").length / path.length;
    const boostScore = Number(
      Math.min(0.014, 0.002 + hopDecay * verifiedRatio * specificity * 0.012).toFixed(5)
    );

    // Accumulate distinct-path boost (up to capped 0.022) so docs supported by MULTIPLE seed paths rise naturally!
    for (const oppId of pathOppIds) {
      const accum = Math.min(0.022, (opportunityBoosts.get(oppId) ?? 0) + boostScore);
      opportunityBoosts.set(oppId, Number(accum.toFixed(5)));
    }
    for (const sigId of pathSigIds) {
      const accum = Math.min(0.02, (signalBoosts.get(sigId) ?? 0) + boostScore);
      signalBoosts.set(sigId, Number(accum.toFixed(5)));
    }

    if (pathOppIds.size > 0 || path.length >= 2) {
      const start = path[0];
      const end = path[path.length - 1];
      const hypKey = `${start.fromEntityId}->${end.toEntityId}`;
      if (!seenHypKeys.has(hypKey) && hypotheses.length < 5) {
        seenHypKeys.add(hypKey);
        const chainSummary = path
          .map((s: GraphPathStep) => `${s.fromName} —[${s.relationType}]→ ${s.toName}`)
          .join(" ; ");
        const isMultiHopBridge = path.length > 1;
        hypotheses.push({
          hypothesisId: `hyp-${crypto.createHash("sha256").update(hypKey).digest("hex").slice(0, 10)}`,
          title: `${start.fromName} → ${end.toName}`,
          reasoning: isMultiHopBridge
            ? `Multi-hop graph bridge (${path.length} hops): ${chainSummary}. Individual edges are evidence-backed; cross-hop strategic conclusion is presented as a hypothesis.`
            : `Direct verified graph link: ${chainSummary}.`,
          verificationStatus: isMultiHopBridge ? "inferred_hypothesis" : "verified_evidence",
          pathSteps: path,
          supportingOpportunityIds: Array.from(pathOppIds),
          supportingSignalIds: Array.from(pathSigIds),
          evidenceUrls: Array.from(pathUrls),
        });
      }
    }
  }

  return {
    trace: {
      linkedEntities: linked.map((e: KgEntity) => ({
        id: e.id,
        name: e.name,
        entityType: e.entityType,
      })),
      traversedHops: maxHops,
      verifiedEdgeCount,
      inferredEdgeCount,
      paths,
      hypotheses,
    },
    opportunityBoosts,
    signalBoosts,
  };
}
