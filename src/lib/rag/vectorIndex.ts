import type { DocumentChunk, IntelligenceSignal, Opportunity } from "../../types/index";
import type { RetrievalFilter } from "../research/retrieverInterface";
import type { IntelligenceStore } from "../storage";
import {
  assertCompatibleEmbeddingSpace,
  filterChunkMetadata,
  resolveEmbeddingSpace,
} from "../storage/pgvector";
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

/**
 * Ensures all provided opportunities and signals are chunked, embedded, and persisted
 * in IntelligenceStore. Skips chunks whose contentHash + embeddingModel + embeddingSpace already match.
 * Refuses to reuse vectors from an incompatible embedding space (e.g., hash-256 vs neural-768).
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
  modelId: string;
  dimension: number;
  fallbackDisclosure?: string;
}> {
  const desiredChunks: DocumentChunk[] = [];
  for (const opp of opportunities) {
    desiredChunks.push(...chunkOpportunity(opp));
  }
  for (const sig of signals) {
    desiredChunks.push(...chunkSignal(sig));
  }

  const activeSpace = embeddingService.getActiveSpace();
  const existingChunks = await store.getChunks({ includeExpired: true });
  const existingMap = new Map(existingChunks.map((c) => [c.chunkId, c]));

  const needsEmbedding: DocumentChunk[] = [];
  const upToDate: DocumentChunk[] = [];

  for (const chunk of desiredChunks) {
    const prev = existingMap.get(chunk.chunkId);
    const sameModel = !prev?.embeddingModel || prev.embeddingModel === activeSpace.modelId;
    const sameDim = prev?.embedding?.length === activeSpace.dimension;
    if (prev && prev.contentHash === chunk.contentHash && sameModel && sameDim && prev.embedding) {
      upToDate.push({
        ...chunk,
        embeddingModel: prev.embeddingModel ?? activeSpace.modelId,
        embeddingSpace: activeSpace.spaceId,
        embeddingDimension: activeSpace.dimension,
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
  let providerKind: "gemini" | "local_semantic_hash" = activeSpace.providerKind;
  let modelId = activeSpace.modelId;
  let dimension = activeSpace.dimension;
  let fallbackDisclosure: string | undefined;

  if (needsEmbedding.length > 0) {
    const embRes = await embeddingService.embedWithCache(needsEmbedding.map((c) => c.text));
    providerKind = embRes.providerKind;
    modelId = embRes.modelId;
    dimension = embRes.vectors[0]?.length ?? activeSpace.dimension;
    const spaceCfg = resolveEmbeddingSpace(modelId, dimension);
    cacheHits = embRes.cacheHits;
    cacheMisses = embRes.cacheMisses;
    embeddingTokens = embRes.tokensProcessed;
    estimatedUsd = embRes.estimatedUsd;
    fallbackDisclosure = embRes.fallbackDisclosure;

    for (let i = 0; i < needsEmbedding.length; i++) {
      needsEmbedding[i].embeddingModel = modelId;
      needsEmbedding[i].embeddingSpace = spaceCfg.spaceId;
      needsEmbedding[i].embeddingDimension = embRes.vectors[i].length;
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
    modelId,
    dimension,
    fallbackDisclosure,
  };
}

/**
 * Space-safe vector similarity search over chunks, returning the highest-scoring chunk per document.
 */
export function searchVectorChunks(
  queryVector: number[],
  chunks: DocumentChunk[],
  filter: RetrievalFilter,
  docKind: "opportunity" | "signal",
  limit = 12,
  minSimilarity = 0.18,
  expectedModel?: string
): ChunkSearchHit[] {
  const bestByDoc = new Map<string, ChunkSearchHit>();

  for (const chunk of chunks) {
    if (chunk.docKind !== docKind) continue;
    if (!filterChunkMetadata(chunk, filter)) continue;
    if (expectedModel) {
      if (!assertCompatibleEmbeddingSpace(expectedModel, queryVector, chunk)) continue;
    } else if (!chunk.embedding || chunk.embedding.length !== queryVector.length) {
      continue;
    }

    const sim = cosineSimilarity(queryVector, chunk.embedding!);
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
