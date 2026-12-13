import type { DomainType, Opportunity, IntelligenceSignal, UserProfile } from "@/types";

/**
 * Future-phase architectural extension interfaces (Phase 2 - Phase 5).
 * Defined as clean TypeScript contracts in Phase 1 without introducing heavy runtime dependencies.
 */

// Phase 2: Hybrid Retrieval, Embeddings & Reranking
export interface EmbeddingProvider {
  readonly modelId: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<number[][]>;
}

export interface VectorIndexAdapter {
  readonly backend: "redisvl" | "pgvector" | "memory";
  upsert(records: Array<{ id: string; vector: number[]; metadata: Record<string, unknown> }>): Promise<void>;
  query(vector: number[], topK: number, filter?: Record<string, unknown>): Promise<Array<{ id: string; score: number }>>;
}

export interface RerankerProvider {
  readonly modelId: string;
  rerank(query: string, candidates: Array<{ id: string; text: string }>): Promise<Array<{ id: string; score: number }>>;
}

// Phase 3: Google ADK, MCP Tools & Sandbox Execution
export interface McpToolDescriptor {
  serverName: string;
  toolName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface AdkAgentSpec {
  id: string;
  name: string;
  role: string;
  modelTier: "cloud_frontier" | "cloud_fast" | "edge_nano";
  allowedTools: string[];
  requiresHumanApprovalForMutations: boolean;
}

export interface SandboxExecutionRequest {
  runtime: "docker";
  image: string;
  command: string[];
  timeoutMs: number;
  networkDisabled: boolean;
}

export interface SandboxExecutionResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

// Phase 3/5: Model Armor & Guardrail Interceptors
export interface GuardrailInspectionResult {
  allowed: boolean;
  riskCategory: "none" | "prompt_injection" | "pii_leak" | "unsafe_url" | "schema_violation";
  reasons: string[];
}

export interface ModelArmorAdapter {
  inspectExternalText(untrustedText: string): Promise<GuardrailInspectionResult>;
  inspectOutput(outputText: string): Promise<GuardrailInspectionResult>;
}

// Phase 4: Redis / Context Caching / Agent Memory / Graph RAG
export interface ContextCacheAdapter {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  invalidate(prefix: string): Promise<void>;
}

export interface AgentMemoryRecord {
  id: string;
  userId: string;
  kind: "preference" | "rejected_opportunity" | "validated_hypothesis" | "domain_insight";
  content: string;
  createdAt: string;
}

export interface AgentMemoryStore {
  record(entry: Omit<AgentMemoryRecord, "id" | "createdAt">): Promise<AgentMemoryRecord>;
  recall(userId: string, query: string, limit?: number): Promise<AgentMemoryRecord[]>;
}

export interface GraphEntityNode {
  id: string;
  type: "organization" | "domain" | "skill" | "policy" | "opportunity" | "signal";
  label: string;
}

export interface GraphEdge {
  fromId: string;
  toId: string;
  relation: "funds" | "requires" | "impacts" | "located_in" | "intersects_with";
  evidenceUrl?: string;
}

export interface GraphRagProvider {
  querySubgraph(seedQuery: string, domains: DomainType[], maxHops?: number): Promise<{
    nodes: GraphEntityNode[];
    edges: GraphEdge[];
  }>;
}

// Phase 5: Hybrid Edge-Cloud Model Routing (e.g. Gemini Nano + Cloud Gemini)
export interface HybridModelRouter {
  routeTask(task: {
    kind: "classify" | "extract" | "synthesize" | "rerank";
    privacySensitivity: "local_only" | "standard";
    maxLatencyMs: number;
  }): "gemini_nano_edge" | "gemini_flash_cloud" | "gemini_pro_cloud";
}

export interface AgenticResearchContext {
  profile: UserProfile;
  opportunities: Opportunity[];
  signals: IntelligenceSignal[];
}
