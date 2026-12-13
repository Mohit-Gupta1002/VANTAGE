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

  let [entities, edges] = await Promise.all([
    store.listKgEntities({ limit: 500 }),
    store.listKgEdges({ limit: 800 }),
  ]);

  // Extract deterministically if the active store/override slice has not yet populated KG tables
  const oppIds = new Set(opportunities.map((o) => o.id));
  const hasCoveredDocs = edges.some((e) => e.sourceDocId && oppIds.has(e.sourceDocId));
  if (entities.length === 0 || (opportunities.length > 0 && !hasCoveredDocs)) {
    const extracted = extractKnowledgeGraphFromRecords(opportunities, signals, []);
    if (extracted.entities.length > 0) {
      await store.upsertKgEntities(extracted.entities);
    }
    if (extracted.edges.length > 0) {
      await store.upsertKgEdges(extracted.edges);
    }
    entities = await store.listKgEntities({ limit: 500 });
    edges = await store.listKgEdges({ limit: 800 });
  }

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

  const paths = traverseBoundedPaths({
    seedEntityIds: linked.map((e) => e.id),
    entities,
    edges,
    maxHops,
    maxPaths: 14,
  });

  const edgeById = new Map<string, KgEdge>(edges.map((e) => [e.id, e]));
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

    const hopDecay = 1 / path.length;
    const verifiedRatio =
      path.filter((s) => s.verificationStatus === "verified_evidence").length / path.length;
    const boostScore = Number((0.02 + hopDecay * verifiedRatio * 0.035).toFixed(5));

    for (const oppId of pathOppIds) {
      opportunityBoosts.set(oppId, Math.max(opportunityBoosts.get(oppId) ?? 0, boostScore));
    }
    for (const sigId of pathSigIds) {
      signalBoosts.set(sigId, Math.max(signalBoosts.get(sigId) ?? 0, boostScore));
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
