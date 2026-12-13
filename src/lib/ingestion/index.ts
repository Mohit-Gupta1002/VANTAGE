export { SOURCE_REGISTRY, getSourceDefinition } from "./registry";
export {
  runIngestionPipeline,
  getAllSourceHealth,
  ALL_ADAPTERS,
  type RunIngestionOptions,
} from "./pipeline";
export {
  normalizeOpportunity,
  normalizeSignal,
  deduplicateOpportunities,
  canonicalizeUrl,
  parseSafeIsoDate,
  parseEndDateFromRange,
} from "./normalize";
export type {
  SourceRegistryEntry,
  RawIngestedOpportunity,
  RawIngestedSignal,
  AdapterFetchResult,
  SourceAdapter,
} from "./types";
