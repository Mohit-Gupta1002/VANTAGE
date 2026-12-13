import type {
  GraphPathStep,
  HistoricalEvent,
  IntelligenceSignal,
  KgEdge,
  KgEntity,
  Opportunity,
} from "../../types/index";
import { RAW_HISTORICAL_EVENTS } from "../data/seed";
import { tokenizeText } from "../research/bm25";
import { getIntelligenceStore, type IntelligenceStore } from "../storage";
import { extractKnowledgeGraphFromRecords } from "./extractor";

/**
 * Ensures the persistent Knowledge Graph contains verified entities & relationships extracted
 * from the active opportunities, signals, and historical archive.
 */
export async function syncKnowledgeGraphFromStore(
  store: IntelligenceStore = getIntelligenceStore(),
  overrides?: {
    opportunities?: Opportunity[];
    signals?: IntelligenceSignal[];
    historicalEvents?: HistoricalEvent[];
  }
): Promise<{ entitiesCount: number; edgesCount: number }> {
  const [opps, sigs] = await Promise.all([
    overrides?.opportunities ?? store.getOpportunities({ includeExpired: false }),
    overrides?.signals ?? store.getSignals(),
  ]);
  const hist = overrides?.historicalEvents ?? RAW_HISTORICAL_EVENTS;

  const extracted = extractKnowledgeGraphFromRecords(opps, sigs, hist);
  if (extracted.entities.length > 0) {
    await store.upsertKgEntities(extracted.entities);
  }
  if (extracted.edges.length > 0) {
    await store.upsertKgEdges(extracted.edges);
  }
  return {
    entitiesCount: extracted.entities.length,
    edgesCount: extracted.edges.length,
  };
}

/**
 * Links free-text query concepts against stored KG entities using deterministic token & alias matching.
 */
export function linkQueryEntities(
  query: string,
  entities: KgEntity[],
  limit = 6
): KgEntity[] {
  const qLower = query.toLowerCase();
  const qTokens = new Set(tokenizeText(query));
  const scored: Array<{ entity: KgEntity; score: number; matchedTokens: string[] }> = [];

  for (const ent of entities) {
    let score = 0;
    const nameLower = ent.name.toLowerCase();
    const isHubType = ent.entityType === "geography" || ent.entityType === "industry";
    if (nameLower.length >= 4 && qLower.includes(nameLower)) {
      score += isHubType ? 1.8 : 4.5;
    }
    // Never tokenize ent.normalizedKey prefix (entity type like 'technology') into content tokens
    const entTokens = Array.from(new Set(tokenizeText(`${ent.name} ${ent.aliases.join(" ")}`)));
    const matchedTokens: string[] = [];
    for (const tok of entTokens) {
      if (qTokens.has(tok)) matchedTokens.push(tok);
    }
    const coverage = matchedTokens.length / Math.max(1, entTokens.length);
    if (matchedTokens.length >= 2 || (matchedTokens.length === 1 && coverage >= 0.5)) {
      const typeWeight = isHubType ? 0.55 : 1.0;
      score += (coverage * 1.4 + matchedTokens.length * 0.7) * typeWeight;
    }
    if (score >= 1.2) {
      scored.push({ entity: ent, score, matchedTokens });
    }
  }

  // Abstention guard: for multi-concept queries (3+ tokens), require >= 2 distinct query tokens linked
  // unless an explicit phrase matched a specific non-hub entity, preventing noisy single-token accidents.
  const distinctQueryTokensMatched = new Set(scored.flatMap((s) => s.matchedTokens));
  const hasSpecificPhraseHit = scored.some((s) => s.score >= 4.0);
  if (qTokens.size >= 3 && distinctQueryTokensMatched.size < 2 && !hasSpecificPhraseHit) {
    return [];
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.entity);
}

/**
 * Bounded multi-hop traversal over persisted KG entities and edges.
 * Enforces cycle protection and caps hop depth cleanly to prevent unconstrained fanout.
 */
export function traverseBoundedPaths(params: {
  seedEntityIds: string[];
  entities: KgEntity[];
  edges: KgEdge[];
  maxHops?: number;
  maxPaths?: number;
}): GraphPathStep[][] {
  const maxHops = Math.max(1, Math.min(3, params.maxHops ?? 2));
  const maxPaths = Math.max(1, Math.min(25, params.maxPaths ?? 12));
  const entityById = new Map(params.entities.map((e) => [e.id, e]));

  const adj = new Map<string, Array<{ edge: KgEdge; neighborId: string }>>();
  for (const edge of params.edges) {
    const fwd = adj.get(edge.sourceEntityId) ?? [];
    fwd.push({ edge, neighborId: edge.targetEntityId });
    adj.set(edge.sourceEntityId, fwd);

    const rev = adj.get(edge.targetEntityId) ?? [];
    rev.push({ edge, neighborId: edge.sourceEntityId });
    adj.set(edge.targetEntityId, rev);
  }

  const paths: GraphPathStep[][] = [];

  interface QueueNode {
    currentId: string;
    visitedIds: Set<string>;
    steps: GraphPathStep[];
  }

  const queue: QueueNode[] = params.seedEntityIds
    .filter((id) => entityById.has(id))
    .map((id) => ({
      currentId: id,
      visitedIds: new Set([id]),
      steps: [],
    }));

  while (queue.length > 0 && paths.length < maxPaths) {
    const node = queue.shift()!;
    if (node.steps.length > 0) {
      paths.push(node.steps);
    }
    if (node.steps.length >= maxHops) continue;

    const fromEnt = entityById.get(node.currentId);
    if (!fromEnt) continue;

    const neighbors = (adj.get(node.currentId) ?? []).slice(0, 8);
    for (const { edge, neighborId } of neighbors) {
      if (node.visitedIds.has(neighborId)) continue;
      const toEnt = entityById.get(neighborId);
      if (!toEnt) continue;

      const step: GraphPathStep = {
        edgeId: edge.id,
        fromEntityId: fromEnt.id,
        fromName: fromEnt.name,
        fromType: fromEnt.entityType,
        relationType: edge.relationType,
        toEntityId: toEnt.id,
        toName: toEnt.name,
        toType: toEnt.entityType,
        verificationStatus: edge.verificationStatus,
        evidenceExcerpt: edge.evidenceExcerpt,
        sourceUrl: edge.sourceUrl,
      };

      const nextVisited = new Set(node.visitedIds);
      nextVisited.add(neighborId);
      queue.push({
        currentId: neighborId,
        visitedIds: nextVisited,
        steps: [...node.steps, step],
      });
    }
  }

  // Prioritize multi-hop paths reaching opportunity or regulation nodes with verified edges
  return paths.sort((a, b) => {
    const scorePath = (p: GraphPathStep[]) =>
      p.length * 0.5 +
      p.filter((s) => s.verificationStatus === "verified_evidence").length * 2 +
      (p.some((s) => s.toType === "opportunity") ? 3 : 0);
    return scorePath(b) - scorePath(a);
  });
}

/**
 * Parameterized PostgreSQL bounded recursive CTE template (`WITH RECURSIVE`) for direct
 * SQL multi-hop graph traversal when PostgreSQL storage is active.
 */
export const POSTGRES_BOUNDED_TRAVERSAL_SQL = `
WITH RECURSIVE graph_walk AS (
  SELECT
    e.id AS edge_id,
    e.source_entity_id,
    e.target_entity_id,
    e.relation_type,
    e.verification_status,
    1 AS depth,
    ARRAY[e.source_entity_id, e.target_entity_id] AS visited
  FROM kg_edges e
  WHERE e.source_entity_id = $1 OR e.target_entity_id = $1
  UNION ALL
  SELECT
    next_e.id AS edge_id,
    next_e.source_entity_id,
    next_e.target_entity_id,
    next_e.relation_type,
    next_e.verification_status,
    gw.depth + 1 AS depth,
    gw.visited || next_e.target_entity_id
  FROM kg_edges next_e
  JOIN graph_walk gw ON next_e.source_entity_id = gw.target_entity_id
  WHERE gw.depth < $2
    AND NOT (next_e.target_entity_id = ANY(gw.visited))
)
SELECT * FROM graph_walk LIMIT $3;
`;
