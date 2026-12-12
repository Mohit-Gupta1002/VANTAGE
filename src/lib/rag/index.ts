export { chunkOpportunity, chunkSignal } from "./chunker";
export {
  CachedEmbeddingService,
  GeminiEmbeddingProvider,
  LocalSemanticHashEmbeddingProvider,
  type CachedEmbeddingResult,
  type RagEmbeddingProvider,
} from "./embeddings";
export {
  cosineSimilarity,
  ensureChunksIndexed,
  searchVectorChunks,
  type ChunkSearchHit,
} from "./vectorIndex";
export {
  fuseWithRRF,
  rerankCandidates,
  type RankedDocCandidate,
} from "./reranker";
export {
  synthesizeGroundedClaims,
  verifyClaimsAgainstChunks,
  type GroundedChunkInput,
  type SynthesisResult,
} from "./synthesizer";
