import { tokenizeText } from "../research/bm25";
import type { DocumentChunk } from "../../types/index";

export interface RankedDocCandidate<T> {
  id: string;
  item: T;
  bm25Score: number;
  bm25Rank: number | null;
  vectorScore: number;
  vectorRank: number | null;
  rrfScore: number;
  finalScore: number;
  bestChunk?: DocumentChunk;
  matchedTerms: string[];
}

/**
 * Reciprocal Rank Fusion (RRF): sum_r 1 / (k + rank_r(d)).
 */
export function fuseWithRRF<T>(
  bm25Hits: Array<{ id: string; item: T; score: number; matchedTerms: string[] }>,
  vectorHits: Array<{ id: string; item: T; score: number; chunk: DocumentChunk }>,
  k = 60
): Array<RankedDocCandidate<T>> {
  const map = new Map<string, RankedDocCandidate<T>>();

  bm25Hits.forEach((hit, idx) => {
    const rank = idx + 1;
    map.set(hit.id, {
      id: hit.id,
      item: hit.item,
      bm25Score: hit.score,
      bm25Rank: rank,
      vectorScore: 0,
      vectorRank: null,
      rrfScore: 1 / (k + rank),
      finalScore: 0,
      matchedTerms: hit.matchedTerms,
    });
  });

  vectorHits.forEach((hit, idx) => {
    const rank = idx + 1;
    const rrfContrib = 1 / (k + rank);
    const existing = map.get(hit.id);
    if (existing) {
      existing.vectorScore = hit.score;
      existing.vectorRank = rank;
      existing.rrfScore += rrfContrib;
      existing.bestChunk = hit.chunk;
    } else {
      map.set(hit.id, {
        id: hit.id,
        item: hit.item,
        bm25Score: 0,
        bm25Rank: null,
        vectorScore: hit.score,
        vectorRank: rank,
        rrfScore: rrfContrib,
        finalScore: 0,
        bestChunk: hit.chunk,
        matchedTerms: [],
      });
    }
  });

  const fused = Array.from(map.values());
  for (const c of fused) {
    c.rrfScore = Number(c.rrfScore.toFixed(6));
    c.finalScore = c.rrfScore;
  }

  fused.sort((a, b) => b.rrfScore - a.rrfScore);
  return fused;
}

/**
 * Deterministic multi-signal reranker evaluating exact token coverage in title,
 * intent-metadata match (location, remote, category), and dual-retriever consensus.
 */
export function rerankCandidates<T>(
  query: string,
  candidates: Array<RankedDocCandidate<T>>,
  extractMeta: (item: T) => {
    title: string;
    geography: string;
    category: string;
    tags: string[];
    isExpired: boolean;
    evidenceQuality: number;
  },
  limit = 8
): Array<RankedDocCandidate<T>> {
  const queryTerms = Array.from(new Set(tokenizeText(query)));
  if (queryTerms.length === 0) return candidates.slice(0, limit);

  const reranked = candidates.map((c) => {
    const meta = extractMeta(c.item);
    const titleTokens = new Set(tokenizeText(meta.title));
    const metaTokens = new Set(
      tokenizeText(`${meta.geography} ${meta.category} ${meta.tags.join(" ")}`)
    );

    const titleCoverage =
      queryTerms.filter((t) => titleTokens.has(t)).length / queryTerms.length;
    const metaCoverage =
      queryTerms.filter((t) => metaTokens.has(t)).length / queryTerms.length;

    const dualConsensus = c.bm25Rank !== null && c.vectorRank !== null ? 0.010 : 0;
    const freshnessFactor = meta.isExpired ? -0.02 : 0.002;
    const qualityBonus = (meta.evidenceQuality / 100) * 0.002;

    const rerankScore =
      c.rrfScore +
      titleCoverage * 0.010 +
      metaCoverage * 0.006 +
      dualConsensus +
      freshnessFactor +
      qualityBonus;

    return {
      ...c,
      finalScore: Number(rerankScore.toFixed(6)),
    };
  });

  reranked.sort((a, b) => b.finalScore - a.finalScore);
  return reranked.slice(0, limit);
}
