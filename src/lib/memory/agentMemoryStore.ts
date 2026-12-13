import crypto from "node:crypto";
import type {
  AgentExecutionMode,
  AgentMemoryEntry,
  AgentSessionRecord,
  MemoryTier,
  ResearchHistoryEntry,
  RetrievalMode,
  UserFeedbackRecord,
} from "../../types/index";
import type { VantageCacheService } from "../cache/redisCache";
import { getVantageCache } from "../cache/redisCache";
import { sanitizeExternalText } from "../security/sanitize";
import { getIntelligenceStore, type IntelligenceStore } from "../storage";

export interface WriteMemoryInput {
  userId: string;
  workspaceId?: string;
  tier: MemoryTier;
  memoryKey: string;
  content: string;
  tags?: string[];
  provenance: string;
  consentGranted: boolean;
  confirmed?: boolean;
  retentionDays?: number;
}

/**
 * Structured multi-tier AgentMemoryStore (Working, Episodic, Semantic) with strict
 * user/workspace isolation, explicit user consent gating, confirmed vs. inferred distinction,
 * and retention policies.
 */
export class AgentMemoryStore {
  private readonly store: IntelligenceStore;
  private readonly cache: VantageCacheService;

  constructor(
    store: IntelligenceStore = getIntelligenceStore(),
    cache: VantageCacheService = getVantageCache()
  ) {
    this.store = store;
    this.cache = cache;
  }

  public async listMemories(options: {
    userId: string;
    workspaceId?: string;
    tier?: MemoryTier;
    onlyConfirmed?: boolean;
    limit?: number;
  }): Promise<AgentMemoryEntry[]> {
    if (!options.userId.trim()) {
      throw new Error("userId is required for isolated memory retrieval.");
    }
    const workspaceId = options.workspaceId ?? "default";
    return this.store.listMemoryEntries({
      userId: options.userId,
      workspaceId,
      tier: options.tier,
      onlyConfirmed: options.onlyConfirmed,
      limit: options.limit,
    });
  }

  public async upsertMemory(input: WriteMemoryInput): Promise<AgentMemoryEntry> {
    if (!input.userId.trim()) {
      throw new Error("userId is required to isolate agent memory.");
    }
    const workspaceId = input.workspaceId ?? "default";
    if (!input.consentGranted && input.tier !== "working") {
      throw new Error(
        "Explicit user consent (consentGranted=true) is required to persist semantic or episodic memory."
      );
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const defaultRetention = input.tier === "working" ? 1 : input.tier === "episodic" ? 90 : 365;
    const retentionDays = Math.max(1, Math.min(730, input.retentionDays ?? defaultRetention));
    const expiresAt = new Date(now.getTime() + retentionDays * 86_400_000).toISOString();

    const entry: AgentMemoryEntry = {
      id: `mem-${crypto.randomBytes(5).toString("hex")}`,
      userId: input.userId,
      workspaceId,
      tier: input.tier,
      memoryKey: sanitizeExternalText(input.memoryKey, 120),
      content: sanitizeExternalText(input.content, 1000),
      tags: (input.tags ?? []).slice(0, 10).map((t) => sanitizeExternalText(t, 48)),
      provenance: sanitizeExternalText(input.provenance, 160),
      consentGranted: Boolean(input.consentGranted),
      // Inferred entries MUST start unconfirmed unless explicitly confirmed by the user
      confirmed: Boolean(input.confirmed),
      retentionDays,
      expiresAt,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const saved = await this.store.upsertMemoryEntry(entry);

    if (input.tier === "working") {
      await this.cache.setJson(
        this.cache.buildUserContextKey(input.userId, workspaceId, `working:${entry.memoryKey}`),
        saved,
        retentionDays * 86_400
      );
    }
    return saved;
  }

  public async confirmMemory(
    id: string,
    userId: string,
    workspaceId = "default"
  ): Promise<AgentMemoryEntry | null> {
    const all = await this.store.listMemoryEntries({ userId, workspaceId, limit: 200 });
    const match = all.find((m) => m.id === id && m.userId === userId && m.workspaceId === workspaceId);
    if (!match) return null;
    return this.store.upsertMemoryEntry({
      ...match,
      confirmed: true,
      consentGranted: true,
      updatedAt: new Date().toISOString(),
    });
  }

  public async updateMemoryContent(
    id: string,
    userId: string,
    workspaceId: string,
    updates: { content?: string; confirmed?: boolean; tags?: string[] }
  ): Promise<AgentMemoryEntry | null> {
    const all = await this.store.listMemoryEntries({ userId, workspaceId, limit: 200 });
    const match = all.find((m) => m.id === id && m.userId === userId && m.workspaceId === workspaceId);
    if (!match) return null;
    return this.store.upsertMemoryEntry({
      ...match,
      content:
        updates.content !== undefined
          ? sanitizeExternalText(updates.content, 1000)
          : match.content,
      confirmed: updates.confirmed !== undefined ? updates.confirmed : match.confirmed,
      tags: updates.tags
        ? updates.tags.slice(0, 10).map((t) => sanitizeExternalText(t, 48))
        : match.tags,
      updatedAt: new Date().toISOString(),
    });
  }

  public async deleteMemory(
    id: string,
    userId: string,
    workspaceId = "default"
  ): Promise<boolean> {
    return this.store.deleteMemoryEntry(id, userId, workspaceId);
  }

  public async recordResearchEpisode(params: {
    userId: string;
    workspaceId?: string;
    sessionId?: string;
    objective: string;
    executionMode: AgentExecutionMode;
    retrievalMode: RetrievalMode;
    evidenceStatus: "grounded" | "partial" | "insufficient";
    matchedOpportunityIds: string[];
    verifiedClaimsCount: number;
    executionOrigin: "live_gemini_adk" | "offline_adk_tools_fallback" | "deterministic_rag";
    latencyMs: number;
    summary: string;
    consentGranted: boolean;
  }): Promise<{ history: ResearchHistoryEntry; session: AgentSessionRecord }> {
    const workspaceId = params.workspaceId ?? "default";
    const nowIso = new Date().toISOString();
    const sessionId = params.sessionId ?? `sess-${crypto.randomBytes(5).toString("hex")}`;

    const history: ResearchHistoryEntry = {
      id: `hist-${crypto.randomBytes(5).toString("hex")}`,
      userId: params.userId,
      workspaceId,
      objective: sanitizeExternalText(params.objective, 300),
      executionMode: params.executionMode,
      retrievalMode: params.retrievalMode,
      evidenceStatus: params.evidenceStatus,
      matchedOpportunityIds: params.matchedOpportunityIds.slice(0, 20),
      verifiedClaimsCount: params.verifiedClaimsCount,
      executionOrigin: params.executionOrigin,
      latencyMs: params.latencyMs,
      summary: sanitizeExternalText(params.summary, 600),
      createdAt: nowIso,
    };

    const existingSess = await this.store.getAgentSession(sessionId, params.userId, workspaceId);
    const session: AgentSessionRecord = {
      sessionId,
      userId: params.userId,
      workspaceId,
      appName: "vantage_orchestrator",
      mode: params.executionMode,
      lastObjective: history.objective,
      state: {
        ...(existingSess?.state ?? {}),
        lastEvidenceStatus: params.evidenceStatus,
        lastMatchedOpportunityIds: history.matchedOpportunityIds,
        lastHistoryId: history.id,
      },
      createdAt: existingSess?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };

    await Promise.all([
      this.store.recordResearchHistory(history),
      this.store.upsertAgentSession(session),
      this.cache.setJson(
        this.cache.buildUserSessionKey(params.userId, workspaceId, sessionId),
        session,
        3600
      ),
    ]);

    if (params.consentGranted) {
      await this.upsertMemory({
        userId: params.userId,
        workspaceId,
        tier: "episodic",
        memoryKey: `research:${history.id}`,
        content: `Researched "${history.objective}" (${history.retrievalMode}, ${history.evidenceStatus}) -> ${history.matchedOpportunityIds.length} opportunities matched.`,
        tags: [params.retrievalMode, params.evidenceStatus],
        provenance: `research_session:${sessionId}`,
        consentGranted: true,
        confirmed: true,
      });
    }

    return { history, session };
  }

  public async recordFeedback(params: {
    userId: string;
    workspaceId?: string;
    targetType: UserFeedbackRecord["targetType"];
    targetId: string;
    action: UserFeedbackRecord["action"];
    rationale?: string;
    consentForMemory?: boolean;
  }): Promise<{ feedback: UserFeedbackRecord; inferredMemory?: AgentMemoryEntry }> {
    const workspaceId = params.workspaceId ?? "default";
    const nowIso = new Date().toISOString();
    const feedback: UserFeedbackRecord = {
      id: `fb-${crypto.randomBytes(5).toString("hex")}`,
      userId: params.userId,
      targetType: params.targetType,
      targetId: sanitizeExternalText(params.targetId, 120),
      action: params.action,
      rationale: params.rationale ? sanitizeExternalText(params.rationale, 300) : undefined,
      createdAt: nowIso,
    };
    await this.store.recordUserFeedback(feedback);

    let inferredMemory: AgentMemoryEntry | undefined;
    if (params.consentForMemory && (params.action === "save" || params.action === "dismiss")) {
      // Explicitly marks preference suggestions as confirmed=false until user validates!
      inferredMemory = await this.upsertMemory({
        userId: params.userId,
        workspaceId,
        tier: "semantic",
        memoryKey: `inferred_pref:${params.action}:${feedback.targetId}`,
        content:
          params.action === "dismiss"
            ? `User dismissed ${params.targetType} ${feedback.targetId}${feedback.rationale ? ` (${feedback.rationale})` : ""}. Treat as tentative negative preference until confirmed.`
            : `User saved ${params.targetType} ${feedback.targetId}${feedback.rationale ? ` (${feedback.rationale})` : ""}.`,
        tags: [params.action, params.targetType],
        provenance: `feedback:${feedback.id}`,
        consentGranted: true,
        confirmed: false,
      });
    }

    return { feedback, inferredMemory };
  }
}
