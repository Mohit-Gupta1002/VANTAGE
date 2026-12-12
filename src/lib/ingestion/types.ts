import type {
  DomainType,
  IntelligenceSignal,
  OpportunityCategory,
  RemoteAvailability,
  SourceQualityTier,
} from "../../types/index";

export interface SourceRegistryEntry {
  sourceId: string;
  name: string;
  kind: "api" | "rss" | "open_data";
  baseUrl: string;
  allowedHosts: string[];
  rateLimitPerMinute: number;
  timeoutMs: number;
  enabled: boolean;
  priorityFocus: string[];
  qualityTier: SourceQualityTier;
  authorityNote: string;
}

export interface RawIngestedOpportunity {
  sourceId: string;
  sourceName: string;
  externalId: string;
  title: string;
  description: string;
  category: OpportunityCategory;
  domains: DomainType[];
  tags: string[];
  organization: string;
  originalSourceUrl: string;
  publishedAt: string | null;
  deadline: string | null;
  geography: string;
  remoteAvailability: RemoteAvailability;
  eligibilityCriteria: string[];
  evidenceExcerpts: string[];
  qualityTier: SourceQualityTier;
  authorityNote: string;
  waysToTest?: string[];
  nextStepHint?: string;
}

export interface RawIngestedSignal {
  sourceId: string;
  sourceName: string;
  externalId: string;
  title: string;
  summary: string;
  domain: DomainType;
  geography: string;
  sourceUrl: string;
  publishedAt: string;
  signalType: IntelligenceSignal["signalType"];
  whyItMatters: string;
  potentialOpportunities: string[];
  evidenceExcerpts: string[];
  tags: string[];
  verificationStatus: IntelligenceSignal["verificationStatus"];
  evidenceQuality: number;
}

export interface AdapterFetchResult {
  opportunities: RawIngestedOpportunity[];
  signals: RawIngestedSignal[];
  latencyMs: number;
}

export interface SourceAdapter {
  readonly definition: SourceRegistryEntry;
  fetch(nowIso?: string): Promise<AdapterFetchResult>;
}
