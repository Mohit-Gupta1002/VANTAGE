export type DomainType =
  | "Artificial Intelligence"
  | "Startups & VC"
  | "Finance & Economics"
  | "Education & Fellowships"
  | "Government Policy"
  | "Climate & Energy"
  | "Healthcare & Biotech"
  | "Real Estate & Infrastructure"
  | "Legaltech & Operations"
  | "Competitions & Grants";

export type OpportunityCategory =
  | "Career & Skill"
  | "Startup & Business"
  | "Research & Innovation"
  | "Investment Themes"
  | "Competitions & Grants"
  | "Emerging Industries & Gaps"
  | "Geographic & Community";

export type OpportunityStatus =
  | "discovered"
  | "investigating"
  | "validating"
  | "executing"
  | "archived";

export type VerificationStatus =
  | "Verified Sourced"
  | "Peer Reviewed"
  | "Direct Regulatory Filing"
  | "Market Signal"
  | "Hypothetical / Modeled";

export type DataFreshness = "live" | "cached" | "expired" | "demo";

export type RemoteAvailability = "remote" | "hybrid" | "onsite" | "unknown";

export type SourceQualityTier =
  | "primary_official"
  | "verified_aggregator"
  | "community_signal"
  | "demo_model";

export interface SourceQualityIndicators {
  tier: SourceQualityTier;
  hasDirectUrl: boolean;
  hasKnownDeadline: boolean;
  hasExplicitEligibility: boolean;
  citationCount: number;
  domainAuthorityNote: string;
}

export interface UserProfile {
  id: string;
  name: string;
  role: string;
  background: string;
  skills: string[];
  interests: string[];
  experience: string;
  capitalRange: "Bootstrap (<$1k)" | "Seed ($1k-$10k)" | "Growth ($10k-$50k)" | "Institutional ($50k+)";
  availableHours: number; // hours per week
  geography: string;
  networkAccess: string[];
  goals: string[];
  riskTolerance: "Conservative" | "Moderate" | "Aggressive" | "Contrarian High-Risk";
  preferredTimeHorizon: "6-12 Months" | "1-2 Years" | "3-5 Years" | "5+ Years";
  workDNA: {
    archetype: "Builder / Architect" | "Operator / Scaler" | "Researcher / Theorist" | "Dealmaker / Connector";
    workStyle: "Async Deep Work" | "Rapid Iteration & Prototyping" | "Community-Centric";
    primarySuperpower: string;
  };
  constraints: string[];
}

export interface IntelligenceSignal {
  id: string;
  title: string;
  summary: string;
  domain: DomainType;
  geography: string;
  sourceId?: string;
  sourceName: string;
  sourceUrl: string;
  publishedAt: string;
  retrievedAt: string;
  lastVerifiedAt?: string;
  signalType: "Policy" | "Breakthrough" | "Capital Influx" | "Adoption Shift" | "Regulatory" | "Grant / Competition";
  whyItMatters: string;
  potentialOpportunities: string[];
  evidenceQuality: number; // 0 - 100
  confidence: "High" | "Medium" | "Low";
  verificationStatus: VerificationStatus;
  freshnessStatus?: DataFreshness;
  evidenceExcerpts?: string[];
  isSampleData: boolean;
  tags: string[];
}

export interface ScoreDimensions {
  evidenceQuality: number; // 25%
  problemStrength: number; // 20%
  timingMomentum: number; // 15%
  feasibility: number; // 15%
  valueCreation: number; // 15%
  strategicDifferentiation: number; // 10%
  totalOpportunityScore: number; // weighted sum
  isInsufficientEvidence: boolean;
  dimensionReasoning: {
    evidenceQuality: string;
    problemStrength: string;
    timingMomentum: string;
    feasibility: string;
    valueCreation: string;
    strategicDifferentiation: string;
  };
}

export interface FitExplanation {
  whyRelevant: string;
  supportingEvidence: string[];
  eligibilitySatisfied: string[];
  eligibilityUnknown: string[];
  whyNow: string;
  nextAction: string;
  scoringBreakdownNote: string;
  fitComponents: {
    skillsAlignment: number;
    eligibilityMatch: number;
    timingUrgency: number;
    geographicCompatibility: number;
    financialFeasibility: number;
    strategicImpact: number;
  };
}

export interface PersonalFitAnalysis {
  personalFitScore: number; // 0 - 100
  whyItMatches: string[];
  advantagesPossessed: string[];
  skillGaps: string[];
  suitabilityRisks: string[];
  recommendedNextStep: string;
  explanation?: FitExplanation;
}

export interface OpportunityEvidenceSource {
  title: string;
  url: string;
  publisher: string;
  date: string;
  quote?: string;
}

export interface Opportunity {
  id: string;
  title: string;
  summary: string;
  category: OpportunityCategory;
  domains: DomainType[];
  domainTags?: string[];
  organization?: string;
  originalSourceUrl?: string;
  sourceId?: string;
  sourceName?: string;
  publishedAt?: string | null;
  deadline?: string | null;
  geography: string;
  remoteAvailability?: RemoteAvailability;
  eligibilityCriteria?: string[];
  evidenceExcerpts?: string[];
  retrievedAt?: string;
  lastVerifiedAt?: string;
  freshnessStatus?: DataFreshness;
  isExpired?: boolean;
  sourceQualityIndicators?: SourceQualityIndicators;
  canonicalKey?: string;
  contentFingerprint?: string;
  timeHorizon: "6-12 months" | "1-2 years" | "3-5 years";

  // Why It Matters
  whyItMatters: {
    underlyingChange: string;
    historicalContext: string;
    currentSignals: string[];
    futureImplications: string;
  };

  // Evidence
  evidence: {
    supportingSources: OpportunityEvidenceSource[];
    counterEvidence: string[];
    assumptions: string[];
    dataGaps: string[];
    confidenceLevel: "High" | "Medium" | "Low" | "Insufficient";
  };

  // Value Capture
  valueCapture: {
    whoBenefits: string[];
    businessModelsOrCareerPathways: string[];
    requiredSkillsAndResources: string[];
    potentialBarriers: string[];
    waysToTest: string[];
  };

  // Recommended Action
  recommendedAction: {
    immediateNextStep: string;
    sevenDayValidationPlan: string[];
    thirtyDayExecutionPlan: string[];
    suggestedMilestones: string[];
    clearSuccessCriteria: string[];
  };

  // Scores
  scores: ScoreDimensions;
  personalFit?: PersonalFitAnalysis;

  // Status & Metadata
  status: OpportunityStatus;
  isSampleData: boolean;
  featured?: boolean;
}

export interface HistoricalEvent {
  id: string;
  domain: DomainType;
  year: number;
  title: string;
  description: string;
  category: "Technological" | "Regulatory" | "Adoption" | "Capital Shift" | "Market Model";
  impact: string;
  keyLessons: string[];
  recurringPattern: string;
  limitOfAnalogy: string;
  sources: Array<{ title: string; url: string }>;
}

export interface IntersectionHypothesis {
  id: string;
  domainA: DomainType;
  domainB: DomainType;
  changesInA: string;
  changesInB: string;
  interactionReason: string;
  emergingUnmetNeed: string;
  whoCouldBenefit: string[];
  supportingEvidence: string[];
  unverifiedAssumptions: string[];
  cheapTestExperiment: string;
  estimatedTimeframe: string;
  confidenceScore?: number;
  evidenceTier?: "Verified Signal Grounded" | "Heuristic Synthesis (Demo)";
  recommendedCategory: OpportunityCategory;
}

export interface ScenarioDetail {
  timeframe: "1 Year" | "3 Years" | "5 Years" | "10 Years";
  title: string;
  narrative: string;
  probability: "High" | "Moderate" | "Plausible Edge";
  keyDrivers: string[];
  earlyIndicators: string[];
}

export interface FutureScenario {
  id: string;
  topic: string;
  domain: DomainType;
  timeframe: "1 Year" | "3 Years" | "5 Years" | "10 Years";
  baseScenario: ScenarioDetail;
  upsideScenario: ScenarioDetail;
  downsideScenario: ScenarioDetail;
  winners: string[];
  losers: string[];
  emergingOpportunities: string[];
  invalidatingAssumptions: string[];
}

export interface UserOpportunityRecord {
  id: string;
  opportunityId: string;
  status: OpportunityStatus;
  notes: string;
  nextAction: string;
  targetDate: string;
  progress: number; // 0 - 100
  experiments: Array<{
    id: string;
    date: string;
    hypothesis: string;
    result: string;
    learning: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export type RetrievalMode =
  | "bm25"
  | "semantic"
  | "hybrid_rrf"
  | "hybrid_reranked"
  | "graph_rag";

export type EmbeddingSpaceId = "local_semantic_hash_256" | "gemini_neural_768";

export interface DocumentChunk {
  chunkId: string;
  docId: string;
  docKind: "opportunity" | "signal";
  section: "overview" | "evidence" | "eligibility" | "action";
  text: string;
  contentHash: string;
  tokenCount: number;
  metadata: {
    title: string;
    organization: string;
    category: string;
    domains: DomainType[];
    geography: string;
    remoteAvailability: RemoteAvailability;
    deadline: string | null;
    isExpired: boolean;
    freshnessStatus: DataFreshness;
    sourceName: string;
    sourceUrl: string;
  };
  embeddingModel?: string;
  embeddingSpace?: EmbeddingSpaceId;
  embeddingDimension?: number;
  embedding?: number[];
  updatedAt: string;
}

export interface ResearchEvidenceExcerpt {
  id: string;
  chunkId?: string;
  section?: DocumentChunk["section"];
  kind: "opportunity" | "signal";
  title: string;
  url: string;
  sourceName: string;
  excerpt: string;
  freshness: DataFreshness;
  relevanceScore: number;
  deadline?: string | null;
}

export interface ResearchClaim {
  text: string;
  citedChunkIds: string[];
  citationReferenceValid: boolean;
  evidenceSupportScore: number;
  supportedByEvidence: boolean;
  contradictionDetected?: boolean;
  verificationMethod?: "lexical_polarity_heuristic";
  verificationNote?: string;
  citations: Array<{
    chunkId: string;
    title: string;
    url: string;
    sourceName: string;
    excerpt: string;
  }>;
  verified: boolean;
}

export interface RetrievalTraceStage {
  stage: string;
  durationMs: number;
  candidateCount: number;
  notes: string;
}

export interface CacheTelemetryStats {
  backend: "redis" | "memory_fallback";
  hits: number;
  misses: number;
  invalidations: number;
  hitRate: number;
}

export interface ResearchExecutionTrace {
  retrievalMode: RetrievalMode;
  embeddingProvider: "gemini" | "local_semantic_hash" | "none";
  embeddingSpace?: EmbeddingSpaceId;
  embeddingDimension?: number;
  vectorBackend?: "pgvector" | "sqlite_memory" | "none";
  synthesisMode: "gemini_rag" | "extractive_fallback" | "abstained";
  fallbackDisclosure?: string;
  totalLatencyMs: number;
  cacheStats: {
    hits: number;
    misses: number;
    redisCacheHit?: boolean;
    cacheBackend?: "redis" | "memory_fallback";
  };
  costEstimate: {
    embeddingTokens: number;
    llmInputTokens: number;
    llmOutputTokens: number;
    estimatedUsd: number;
  };
  stages: RetrievalTraceStage[];
}

export type KgEntityType =
  | "organization"
  | "opportunity"
  | "technology"
  | "industry"
  | "skill"
  | "research_topic"
  | "university"
  | "geography"
  | "government_programme"
  | "regulation"
  | "historical_event";

export type KgRelationType =
  | "OFFERS_OPPORTUNITY"
  | "REQUIRES_SKILL"
  | "FOCUSES_ON"
  | "IN_GEOGRAPHY"
  | "IMPACTS_DOMAIN"
  | "REGULATES"
  | "FUNDS"
  | "AFFILIATED_WITH"
  | "PRECEDED_BY"
  | "HYPOTHESIZED_CONNECTION";

export type KgVerificationStatus = "verified_evidence" | "inferred_hypothesis";

export interface KgEntity {
  id: string;
  normalizedKey: string;
  name: string;
  aliases: string[];
  entityType: KgEntityType;
  provenance: string;
  sourceUrl?: string;
  extractionMethod: "deterministic_extractor" | "curated_seed" | "adk_linked";
  verificationStatus: KgVerificationStatus;
  evidenceExcerpts: string[];
  createdAt: string;
  updatedAt: string;
}

export interface KgEdge {
  id: string;
  sourceEntityId: string;
  targetEntityId: string;
  relationType: KgRelationType;
  weight: number;
  provenance: string;
  sourceDocId?: string;
  sourceUrl?: string;
  evidenceExcerpt: string;
  extractionMethod: "deterministic_extractor" | "curated_seed" | "graph_traversal_inference";
  verificationStatus: KgVerificationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface GraphPathStep {
  edgeId: string;
  fromEntityId: string;
  fromName: string;
  fromType: KgEntityType;
  relationType: KgRelationType;
  toEntityId: string;
  toName: string;
  toType: KgEntityType;
  verificationStatus: KgVerificationStatus;
  evidenceExcerpt: string;
  sourceUrl?: string;
}

export interface GraphRagHypothesis {
  hypothesisId: string;
  title: string;
  reasoning: string;
  verificationStatus: KgVerificationStatus;
  pathSteps: GraphPathStep[];
  supportingOpportunityIds: string[];
  supportingSignalIds: string[];
  evidenceUrls: string[];
}

export interface GraphRagTrace {
  linkedEntities: Array<{ id: string; name: string; entityType: KgEntityType }>;
  traversedHops: number;
  verifiedEdgeCount: number;
  inferredEdgeCount: number;
  paths: GraphPathStep[][];
  hypotheses: GraphRagHypothesis[];
}

export type MemoryTier = "working" | "episodic" | "semantic";

export interface AgentMemoryEntry {
  id: string;
  userId: string;
  workspaceId: string;
  tier: MemoryTier;
  memoryKey: string;
  content: string;
  tags: string[];
  provenance: string;
  consentGranted: boolean;
  confirmed: boolean;
  retentionDays: number;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchHistoryEntry {
  id: string;
  userId: string;
  workspaceId: string;
  objective: string;
  executionMode: AgentExecutionMode;
  retrievalMode: RetrievalMode;
  evidenceStatus: "grounded" | "partial" | "insufficient";
  matchedOpportunityIds: string[];
  verifiedClaimsCount: number;
  executionOrigin: "live_gemini_adk" | "offline_adk_tools_fallback" | "deterministic_rag";
  latencyMs: number;
  summary: string;
  createdAt: string;
}

export interface AgentSessionRecord {
  sessionId: string;
  userId: string;
  workspaceId: string;
  appName: string;
  mode: AgentExecutionMode;
  state: Record<string, unknown>;
  lastObjective?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserFeedbackRecord {
  id: string;
  userId: string;
  targetType: "opportunity" | "claim" | "research" | "memory" | "graph_edge";
  targetId: string;
  action: "save" | "dismiss" | "upvote" | "downvote" | "correct";
  rationale?: string;
  createdAt: string;
}

export interface ResearchReport {
  id: string;
  query: string;
  title: string;
  domain: DomainType | "All";
  historicalContext: string;
  currentSignals: string[];
  matchedOpportunities?: Array<{
    id: string;
    title: string;
    organization: string;
    category: OpportunityCategory;
    url: string;
    deadline: string | null;
    freshness: DataFreshness;
    relevanceScore: number;
    opportunityScore: number;
  }>;
  claims?: ResearchClaim[];
  evidenceExcerpts?: ResearchEvidenceExcerpt[];
  evidenceStatus?: "grounded" | "partial" | "insufficient";
  retrievalMode?: "live_bm25" | "mixed_live_demo" | "insufficient_evidence" | RetrievalMode;
  executionTrace?: ResearchExecutionTrace;
  graphRagTrace?: GraphRagTrace;
  graphHypotheses?: GraphRagHypothesis[];
  missingEvidenceNote?: string;
  crossDomainConnections: string[];
  scenarios: string[];
  sources: Array<{ title: string; url: string }>;
  generatedAt: string;
  confidence: "High" | "Medium" | "Low" | "Insufficient";
  isDemo: boolean;
}

export interface SourceHealthRecord {
  sourceId: string;
  name: string;
  kind: "api" | "rss" | "open_data";
  baseUrl: string;
  enabled: boolean;
  status: "healthy" | "degraded" | "failing" | "never_synced";
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastLatencyMs: number | null;
  itemsFetched: number;
  itemsPersisted: number;
  duplicatesSkipped: number;
  consecutiveFailures: number;
  lastError: string | null;
  rateLimitPerMinute: number;
  priorityFocus: string[];
}

export interface IngestionRunSummary {
  runId: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  triggeredBy: "manual" | "api" | "cli" | "auto";
  sourcesAttempted: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  totalFetched: number;
  newOpportunities: number;
  updatedOpportunities: number;
  newSignals: number;
  duplicatesSkipped: number;
  expiredMarked: number;
  sourceResults: Array<{
    sourceId: string;
    name: string;
    ok: boolean;
    latencyMs: number;
    fetchedCount: number;
    persistedOpportunities: number;
    persistedSignals: number;
    duplicatesSkipped: number;
    error?: string;
  }>;
}

export interface StorageStats {
  backend: "sqlite" | "json" | "postgres";
  location: string;
  totalOpportunities: number;
  liveOpportunities: number;
  cachedOpportunities: number;
  expiredOpportunities: number;
  totalSignals: number;
  liveSignals: number;
  lastSuccessfulSyncAt: string | null;
  totalIngestionRuns: number;
}

export type AgentExecutionMode = "deterministic_rag" | "adk_single_agent" | "adk_multi_agent";

export interface AgentObservatoryToolCall {
  callId: string;
  agentName: string;
  toolName: string;
  argsSummary: Record<string, unknown>;
  status: "allowed" | "blocked_guardrail" | "blocked_approval" | "error";
  durationMs: number;
  startedAt: string;
  resultSummary: string;
  blockedReason?: string;
}

export interface AgentObservatoryStep {
  agentName: string;
  role: string;
  status: "completed" | "abstained" | "blocked" | "fallback" | "error";
  startedAt: string;
  durationMs: number;
  model: string;
  provider: "google_adk_gemini" | "adk_deterministic_tools" | "deterministic_fallback";
  decisionSummary: string;
  inputTokens: number;
  outputTokens: number;
  estimatedUsd: number;
}

export interface AgentObservatoryReport {
  runId: string;
  mode: AgentExecutionMode;
  objective: string;
  status: "completed" | "insufficient_evidence" | "approval_required" | "blocked" | "fallback";
  startedAt: string;
  completedAt: string;
  totalLatencyMs: number;
  model: string;
  provider: "google_adk_gemini" | "adk_deterministic_tools" | "deterministic_fallback";
  executionOrigin: "live_gemini_adk" | "offline_adk_tools_fallback";
  fallbackDisclosure?: string;
  errors: string[];
  approvalRequired: boolean;
  approvalPrompt?: string;
  guardrailsTriggered: string[];
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
    estimatedUsd: number;
  };
  agents: AgentObservatoryStep[];
  toolCalls: AgentObservatoryToolCall[];
  researchReport: ResearchReport;
  strategicBriefing: string;
  recommendedActions: string[];
}

// --- Phase 5: Autonomous Monitoring, Proactive Briefings, Hybrid Routing & Observability ---

export type MonitoringTopicKey =
  | "ai_engineering_internships"
  | "research_university"
  | "fellowships"
  | "startup_grants"
  | "hackathons_events"
  | "emerging_tech";

export interface MonitoringScheduleConfig {
  enabled: boolean;
  intervalMinutes: number;
  topics: Record<MonitoringTopicKey, boolean>;
  deadlineAlertWindowDays: number;
  externalAlertsOptIn: boolean;
  externalChannel: "none" | "webhook" | "email_digest";
  externalTargetUrl?: string;
  externalMaxPerDay: number;
  updatedAt: string;
}

export interface ScheduledJobRunRecord {
  jobId: string;
  idempotencyKey: string;
  trigger: "cron_worker" | "manual_api" | "in_app_tick";
  status: "succeeded" | "skipped_locked" | "skipped_disabled" | "partial_failure" | "failed";
  startedAt: string;
  completedAt: string;
  durationMs: number;
  sourcesAttempted: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  newOpportunities: number;
  updatedOpportunities: number;
  changedEligibilityCount: number;
  deadlinesTracked: number;
  errorMessage?: string;
}

export type NotificationCategory =
  | "new_opportunity"
  | "approaching_deadline"
  | "changed_eligibility"
  | "source_update"
  | "emerging_research"
  | "personalized_recommendation";

export interface InAppNotification {
  id: string;
  category: NotificationCategory;
  severity: "urgent" | "actionable" | "info";
  title: string;
  summary: string;
  evidenceSourceName: string;
  evidenceUrl: string;
  recommendedAction: string;
  opportunityId?: string;
  deadline?: string | null;
  daysUntilDeadline?: number | null;
  createdAt: string;
  read: boolean;
  dismissed: boolean;
}

export interface EligibilityDiffItem {
  opportunityId: string;
  title: string;
  sourceName: string;
  sourceUrl: string;
  previousCriteria: string[];
  currentCriteria: string[];
  detectedAt: string;
}

export interface ProactiveBriefingReport {
  generatedAt: string;
  dataOrigin: "live_and_cached" | "demo_only";
  scheduleEnabled: boolean;
  newlyDiscovered: Array<{
    id: string;
    title: string;
    category: OpportunityCategory;
    sourceName: string;
    url: string;
    topicMatched: MonitoringTopicKey | "general";
    retrievedAt: string;
  }>;
  approachingDeadlines: Array<{
    id: string;
    title: string;
    deadline: string;
    daysRemaining: number;
    sourceName: string;
    url: string;
    personalFitScore: number;
  }>;
  changedEligibility: EligibilityDiffItem[];
  sourceUpdates: Array<{
    sourceId: string;
    sourceName: string;
    status: "healthy" | "degraded" | "failing" | "never_synced";
    lastSyncedAt: string;
    recordsFetched: number;
    lastError?: string | null;
  }>;
  emergingResearch: Array<{
    id: string;
    title: string;
    sourceName: string;
    url: string;
    publishedAt: string;
    evidenceQuality: number;
  }>;
  personalizedRecommendations: Array<{
    id: string;
    title: string;
    totalScore: number;
    personalFitScore: number;
    whyNow: string;
    nextAction: string;
    url: string;
  }>;
  notifications: InAppNotification[];
  externalDispatchStatus:
    | "disabled_opt_in_required"
    | "skipped_no_verified_target"
    | "rate_limited"
    | "ready_opt_in_digest_only";
}

export type ModelTaskComplexity =
  | "local_extraction"
  | "local_classification"
  | "local_ranking"
  | "cloud_synthesis"
  | "cloud_agentic_reasoning";

export interface HybridRouteDecision {
  taskType: ModelTaskComplexity;
  selectedBackend: "deterministic_local" | "browser_prompt_api_optional" | "cloud_gemini";
  modelId: string;
  rationale: string;
  privacyPreservedLocal: boolean;
  estimatedCostUsd: number;
  estimatedLatencyTier: "sub_20ms" | "sub_150ms" | "cloud_1s_plus";
  fallbackDisclosure?: string;
}

export interface TelemetryMetricSnapshot {
  capturedAt: string;
  processUptimeSeconds: number;
  apiRequestsTotal: number;
  apiErrorsTotal: number;
  apiAvgLatencyMs: number;
  authFailuresTotal: number;
  ingestionRunsTotal: number;
  ingestionFailuresTotal: number;
  scheduledJobsTotal: number;
  scheduledJobFailuresTotal: number;
  agentExecutionsTotal: number;
  agentToolCallsTotal: number;
  agentToolErrorsTotal: number;
  retrievalExecutionsTotal: number;
  retrievalAvgLatencyMs: number;
  aiCallsTotal: number;
  aiEstimatedUsdToday: number;
  cacheBackend: "redis" | "memory_fallback";
  cacheHitRate: number;
  storageBackend: "postgres" | "sqlite" | "json";
  recentSpans: Array<{
    spanId: string;
    traceId: string;
    name: string;
    status: "ok" | "error";
    durationMs: number;
    startedAt: string;
    attributes: Record<string, string | number | boolean>;
  }>;
}
