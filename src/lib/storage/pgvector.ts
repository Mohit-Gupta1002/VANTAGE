import type { DocumentChunk, EmbeddingSpaceId } from "../../types/index";
import type { RetrievalFilter } from "../research/retrieverInterface";
import type { VectorSearchHitRecord } from "./types";

export interface EmbeddingSpaceConfig {
  spaceId: EmbeddingSpaceId;
  dimension: number;
  columnName: "embedding_hash_256" | "embedding_neural_768";
  providerKind: "gemini" | "local_semantic_hash";
}

export function getConfigurableHashDimension(): number {
  const n = Number(process.env.VANTAGE_HASH_EMBED_DIM ?? 256);
  return Number.isInteger(n) && n >= 32 && n <= 2048 ? n : 256;
}

export function getConfigurableNeuralDimension(): number {
  const n = Number(process.env.VANTAGE_GEMINI_EMBED_DIM ?? 768);
  return Number.isInteger(n) && n >= 64 && n <= 3072 ? n : 768;
}

export function resolveEmbeddingSpace(
  modelId: string,
  vectorLength?: number
): EmbeddingSpaceConfig {
  const lower = modelId.toLowerCase();
  if (lower.includes("local-semantic-hash") || lower.includes("hash")) {
    return {
      spaceId: "local_semantic_hash_256",
      dimension: vectorLength ?? getConfigurableHashDimension(),
      columnName: "embedding_hash_256",
      providerKind: "local_semantic_hash",
    };
  }
  return {
    spaceId: "gemini_neural_768",
    dimension: vectorLength ?? getConfigurableNeuralDimension(),
    columnName: "embedding_neural_768",
    providerKind: "gemini",
  };
}

/**
 * Formats a numeric vector for parameterized pgvector `$1::vector` binding while enforcing
 * exact dimension integrity and finite values to prevent mixed-space corruption.
 */
export function formatPgVectorLiteral(vector: number[], expectedDim: number): string {
  if (!Array.isArray(vector) || vector.length !== expectedDim) {
    throw new Error(
      `Embedding dimension mismatch: expected ${expectedDim} dimensions, got ${vector?.length ?? 0}. Refusing to mix embedding spaces.`
    );
  }
  const clean = vector.map((v) => {
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new Error("Embedding contains non-finite numeric entry.");
    }
    return Number(v.toFixed(6));
  });
  return `[${clean.join(",")}]`;
}

/**
 * Verifies two embedding payloads share identical space & dimension before cosine math.
 */
export function assertCompatibleEmbeddingSpace(
  queryModel: string,
  queryVector: number[],
  chunk: Pick<DocumentChunk, "embeddingModel" | "embeddingDimension" | "embedding">
): boolean {
  if (!chunk.embedding || chunk.embedding.length === 0) return false;
  if (chunk.embedding.length !== queryVector.length) return false;
  if (chunk.embeddingModel && chunk.embeddingModel !== queryModel) return false;
  if (chunk.embeddingDimension && chunk.embeddingDimension !== queryVector.length) return false;
  return true;
}

export function cosineSimilarityStrict(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) {
    throw new Error(
      `Incompatible embedding dimensions (${a.length} vs ${b.length}); spaces must never be mixed.`
    );
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function filterChunkMetadata(chunk: DocumentChunk, filter: RetrievalFilter): boolean {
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

export function searchInMemoryChunksSpaceSafe(
  queryVector: number[],
  queryModel: string,
  chunks: DocumentChunk[],
  options: {
    docKind?: "opportunity" | "signal";
    includeExpired?: boolean;
    domain?: RetrievalFilter["domain"];
    category?: RetrievalFilter["category"];
    geography?: string;
    limit?: number;
    minSimilarity?: number;
  }
): VectorSearchHitRecord[] {
  const filter: RetrievalFilter = {
    includeExpired: options.includeExpired ?? false,
    domain: options.domain,
    category: options.category,
    geography: options.geography,
  };
  const minSim = options.minSimilarity ?? 0.18;
  const limit = Math.max(1, options.limit ?? 12);
  const bestByDoc = new Map<string, VectorSearchHitRecord>();

  for (const chunk of chunks) {
    if (options.docKind && chunk.docKind !== options.docKind) continue;
    if (!filterChunkMetadata(chunk, filter)) continue;
    if (!assertCompatibleEmbeddingSpace(queryModel, queryVector, chunk)) continue;

    const sim = cosineSimilarityStrict(queryVector, chunk.embedding!);
    if (sim < minSim) continue;

    const prev = bestByDoc.get(chunk.docId);
    if (!prev || sim > prev.similarity) {
      bestByDoc.set(chunk.docId, { chunk, similarity: Number(sim.toFixed(4)) });
    }
  }

  return Array.from(bestByDoc.values())
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}
