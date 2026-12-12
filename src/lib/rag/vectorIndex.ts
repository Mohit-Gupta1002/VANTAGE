import type { DocumentChunk, IntelligenceSignal, Opportunity } from "../../types/index";
import type { RetrievalFilter } from "../research/retrieverInterface";
import type { IntelligenceStore } from "../storage";
import { chunkOpportunity, chunkSignal } from "./chunker";
import { CachedEmbeddingService } from "./embeddings";

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export interface ChunkSearchHit {
  chunk: DocumentChunk;
  score: number;
}

function chunkMatchesFilter(chunk: DocumentChunk, filter: RetrievalFilter): boolean {
  const meta = chunk.metadata;
  if (!filter.includeExpired && meta.isExpired) return false;
  if (filter.freshness && filter.freshness !== "all" && meta.freshnessStatus !== filter.freshness) {
    return false;
  }
  if (filter.domain && filter.domain !== "All" && !meta.domains.includes(filter.domain)) {
    return false;
  }
  if (filter.category && filter.category !== "All" && meta.category !== filter.category) {
    return false;
  }
  if (
    filter.geography &&
    filter.geography !== "All" &&
    !meta.geography.toLowerCase().includes(filter.geography.toLowerCase())
  ) {
    return false;
  }
  if (
    filter.remoteAvailability &&
    filter.remoteAvailability !== "All" &&
    meta.remoteAvailability !== filter.remoteAvailability
  ) {
    return false;
  }
  return true;
}

/**
 * Ensures all provided opportunities and signals are chunked, embedded, and persisted
 * in IntelligenceStore. Skips chunks whose contentHash + embeddingModel already match.
 */
export async function ensureChunksIndexed(
  opportunities: Opportunity[],
  signals: IntelligenceSignal[],
  store: IntelligenceStore,
  embeddingService: CachedEmbeddingService
): Promise<{
  chunks: DocumentChunk[];
  newlyIndexedCount: number;
  cacheHits: number;
  cacheMisses: number;
  embeddingTokens: number;
  estimatedUsd: number;
  providerKind: "gemini" | "local_semantic_hash";
  fallbackDisclosure?: string;
}> {
  const desiredChunks: DocumentChunk[] = [];
  for (const opp of opportunities) {
    desiredChunks.push(...chunkOpportunity(opp));
  }
  for (const sig of signals) {
    desiredChunks.push(...chunkSignal(sig));
  }

  const existingChunks = await store.getChunks({ includeExpired: true });
  const existingMap = new Map(existingChunks.map((c) => [c.chunkId, c]));

  const needsEmbedding: DocumentChunk[] = [];
  const upToDate: DocumentChunk[] = [];

  for (const chunk of desiredChunks) {
    const prev = existingMap.get(chunk.chunkId);
    if (prev && prev.contentHash === chunk.contentHash && prev.embedding && prev.embedding.length > 0) {
      upToDate.push({
        ...chunk,
        embeddingModel: prev.embeddingModel,
        embedding: prev.embedding,
      });
    } else {
      needsEmbedding.push(chunk);
    }
  }

  let cacheHits = 0;
  let cacheMisses = 0;
  let embeddingTokens = 0;
  let estimatedUsd = 0;
  let providerKind: "gemini" | "local_semantic_hash" = "local_semantic_hash";
  let fallbackDisclosure: string | undefined;

  if (needsEmbedding.length > 0) {
    const embRes = await embeddingService.embedWithCache(needsEmbedding.map((c) => c.text));
    providerKind = embRes.providerKind;
    cacheHits = embRes.cacheHits;
    cacheMisses = embRes.cacheMisses;
    embeddingTokens = embRes.tokensProcessed;
    estimatedUsd = embRes.estimatedUsd;
    fallbackDisclosure = embRes.fallbackDisclosure;

    for (let i = 0; i < needsEmbedding.length; i++) {
      needsEmbedding[i].embeddingModel = embRes.modelId;
      needsEmbedding[i].embedding = embRes.vectors[i];
    }
    await store.upsertChunks(needsEmbedding);
  }

  return {
    chunks: [...upToDate, ...needsEmbedding],
    newlyIndexedCount: needsEmbedding.length,
    cacheHits,
    cacheMisses,
    embeddingTokens,
    estimatedUsd,
    providerKind,
    fallbackDisclosure,
  };
}

/**
 * Vector similarity search over persisted chunks, returning the highest-scoring chunk per document.
 */
export function searchVectorChunks(
  queryVector: number[],
  chunks: DocumentChunk[],
  filter: RetrievalFilter,
  docKind: "opportunity" | "signal",
  limit = 12,
  minSimilarity = 0.18
): ChunkSearchHit[] {
  const bestByDoc = new Map<string, ChunkSearchHit>();

  for (const chunk of chunks) {
    if (chunk.docKind !== docKind) continue;
    if (!chunkMatchesFilter(chunk, filter)) continue;
    if (!chunk.embedding || chunk.embedding.length === 0) continue;

    const sim = cosineSimilarity(queryVector, chunk.embedding);
    if (sim < minSimilarity) continue;

    const prev = bestByDoc.get(chunk.docId);
    if (!prev || sim > prev.score) {
      bestByDoc.set(chunk.docId, { chunk, score: Number(sim.toFixed(4)) });
    }
  }

  return Array.from(bestByDoc.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
