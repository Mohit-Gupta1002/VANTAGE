import crypto from "node:crypto";
import type {
  AgentExecutionMode,
  AgentObservatoryReport,
  AgentObservatoryStep,
  AgentObservatoryToolCall,
  DomainType,
  Opportunity,
  ResearchReport,
  RetrievalMode,
} from "../../types/index";
import { executeVantageMcpTool, type McpToolResult } from "../mcp/tools";
import { AgentMemoryStore } from "../memory/agentMemoryStore";
import { executeResearchQuery } from "../research";
import { recordAgentMetric } from "../observability/telemetry";
import {
  reconcileAiExecutionBudget,
  reserveAiExecutionBudget,
} from "../security/budget";
import { detectPromptInjection, sanitizeExternalText } from "../security/sanitize";
import type { IntelligenceStore } from "../storage";

export interface OrchestratorRunOptions {
  objective: string;
  mode: AgentExecutionMode;
  domain?: DomainType | "All";
  geography?: string;
  retrievalMode?: RetrievalMode;
  authorized: boolean;
  humanApproved?: boolean;
  requestSaveId?: string;
  allowLiveLlm?: boolean;
  userId?: string;
  workspaceId?: string;
  maxToolCalls?: number;
  maxDuplicateCalls?: number;
  adkServiceUrl?: string;
  serviceToken?: string;
  store?: IntelligenceStore;
  opportunitiesOverride?: Opportunity[];
}

function redactSecretString(val: string): string {
  return val
    .replace(/Bearer\s+[A-Za-z0-9._\-]{8,}/gi, "[REDACTED]")
    .replace(/AIza[0-9A-Za-z\-_]{16,}/g, "[REDACTED]")
    .replace(/(?:token|secret|api_key|password)\s*[=:]\s*\S+/gi, "[REDACTED]");
}

/**
 * Invokes external Python Google ADK service when ADK_SERVICE_URL is configured
 * and reachable over approved local/service HTTP, returning null to trigger clean deterministic fallback.
 */
async function tryExternalAdkService(
  opts: OrchestratorRunOptions
): Promise<AgentObservatoryReport | null> {
  const baseUrl = (opts.adkServiceUrl ?? process.env.ADK_SERVICE_URL ?? "").trim().replace(/\/+$/, "");
  if (!baseUrl || opts.mode === "deterministic_rag") return null;

  try {
    const parsedUrl = new URL(baseUrl);
    if (
      parsedUrl.protocol !== "http:" &&
      parsedUrl.protocol !== "https:"
    ) {
      return null;
    }
  } catch {
    return null;
  }

  const token = (
    opts.serviceToken ??
    process.env.VANTAGE_ADMIN_TOKEN ??
    process.env.VANTAGE_INGEST_TOKEN ??
    ""
  ).trim();

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["x-vantage-token"] = token;

  const hasKey = Boolean(
    process.env.GEMINI_API_KEY?.trim() && !process.env.GEMINI_API_KEY.includes("your_")
  );
  const needsLiveBudget = Boolean(opts.allowLiveLlm && opts.authorized && hasKey);
  let reservationId: string | undefined;
  let actualUsd = 0;

  if (needsLiveBudget) {
    const reservation = await reserveAiExecutionBudget(0.025);
    if (!reservation.allowed) {
      return null;
    }
    reservationId = reservation.reservationId;
  }

  try {
    const res = await fetch(`${baseUrl}/run`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        objective: opts.objective,
        mode: opts.mode,
        domain: opts.domain ?? "All",
        geography: opts.geography ?? "",
        callerAuthorized: opts.authorized,
        humanApproved: Boolean(opts.humanApproved),
        requestSaveId: opts.requestSaveId,
        allowLiveLlm: Boolean(opts.allowLiveLlm && opts.authorized),
      }),
      signal: AbortSignal.timeout(35_000),
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as Record<string, unknown>;
    actualUsd = Number((raw.tokenUsage as Record<string, unknown> | undefined)?.estimatedUsd ?? 0);
    const evData = (raw.evidenceData ?? {}) as Partial<ResearchReport>;
    const researchReport: ResearchReport = {
      id: `rep-adk-${Date.now()}`,
      query: opts.objective,
      title: `Agentic Intelligence Briefing: ${opts.objective}`,
      domain: opts.domain ?? "All",
      historicalContext: "Retrieved via VANTAGE MCP historical context tool.",
      currentSignals: [],
      matchedOpportunities: evData.matchedOpportunities ?? [],
      claims: evData.claims ?? [],
      evidenceExcerpts: evData.evidenceExcerpts ?? [],
      evidenceStatus: evData.evidenceStatus ?? "insufficient",
      retrievalMode: (evData.retrievalMode as ResearchReport["retrievalMode"]) ?? "hybrid_rrf",
      executionTrace: evData.executionTrace,
      missingEvidenceNote: evData.missingEvidenceNote,
      crossDomainConnections: [],
      scenarios: [],
      sources: evData.sources ?? [],
      generatedAt: new Date().toISOString(),
      confidence:
        evData.evidenceStatus === "grounded"
          ? "High"
          : evData.evidenceStatus === "partial"
            ? "Medium"
            : "Insufficient",
      isDemo: false,
    };

    return {
      runId: String(raw.runId ?? `adk-${Date.now()}`),
      mode: opts.mode,
      objective: opts.objective,
      status: (raw.status as AgentObservatoryReport["status"]) ?? "fallback",
      startedAt: String(raw.startedAt ?? new Date().toISOString()),
      completedAt: String(raw.completedAt ?? new Date().toISOString()),
      totalLatencyMs: Number(raw.totalLatencyMs ?? 0),
      model: String(raw.model ?? "adk-deterministic-tools"),
      provider: (raw.provider as AgentObservatoryReport["provider"]) ?? "adk_deterministic_tools",
      executionOrigin:
        (raw.executionOrigin as AgentObservatoryReport["executionOrigin"]) ??
        "offline_adk_tools_fallback",
      fallbackDisclosure: raw.fallbackDisclosure ? String(raw.fallbackDisclosure) : undefined,
      errors: Array.isArray(raw.errors) ? raw.errors.map(String) : [],
      approvalRequired: Boolean(raw.approvalRequired),
      approvalPrompt: raw.approvalPrompt ? String(raw.approvalPrompt) : undefined,
      guardrailsTriggered: Array.isArray(raw.guardrailsTriggered)
        ? raw.guardrailsTriggered.map(String)
        : [],
      tokenUsage: {
        inputTokens: Number((raw.tokenUsage as Record<string, unknown> | undefined)?.inputTokens ?? 0),
        outputTokens: Number((raw.tokenUsage as Record<string, unknown> | undefined)?.outputTokens ?? 0),
        estimatedUsd: Number((raw.tokenUsage as Record<string, unknown> | undefined)?.estimatedUsd ?? 0),
      },
      agents: (raw.agents as AgentObservatoryStep[]) ?? [],
      toolCalls: (raw.toolCalls as AgentObservatoryToolCall[]) ?? [],
      researchReport,
      strategicBriefing: String(raw.strategicBriefing ?? ""),
      recommendedActions: Array.isArray(raw.recommendedActions)
        ? raw.recommendedActions.map(String)
        : [],
    };
  } catch {
    return null;
  } finally {
    if (reservationId) {
      await reconcileAiExecutionBudget(reservationId, actualUsd);
    }
  }
}

/**
 * Executes either Phase 2 Deterministic RAG, ADK Single-Agent Baseline, or ADK Multi-Agent Orchestration.
 * Routes through Python Google ADK sidecar when available; falls back cleanly to guarded
 * deterministic MCP tool orchestration when offline or ADK service is unavailable.
 */
export async function executeAgenticResearch(
  opts: OrchestratorRunOptions
): Promise<AgentObservatoryReport> {
  const t0 = performance.now();
  const startedAt = new Date().toISOString();
  const runId = `obs-${crypto.randomBytes(5).toString("hex")}`;
  const objective = sanitizeExternalText(opts.objective, 400);

  // Guardrail 1: Objective-level prompt injection inspection before any agent/tool runs
  const injScan = detectPromptInjection(opts.objective);
  if (injScan.flagged) {
    const emptyReport = await executeResearchQuery({
      query: "__blocked_unsafe_query__",
      includeDemoFallback: false,
      enableGemini: false,
      store: opts.store,
      opportunitiesOverride: [],
      signalsOverride: [],
    });
    return {
      runId,
      mode: opts.mode,
      objective,
      status: "blocked",
      startedAt,
      completedAt: new Date().toISOString(),
      totalLatencyMs: Number((performance.now() - t0).toFixed(2)),
      model: "vantage-guardrail-v3",
      provider: "deterministic_fallback",
      executionOrigin: "offline_adk_tools_fallback",
      fallbackDisclosure: `Prompt-injection directive blocked before execution (${injScan.matchedPatterns[0]}).`,
      errors: [`Blocked unsafe directive: ${injScan.matchedPatterns.join(", ")}`],
      approvalRequired: false,
      guardrailsTriggered: ["input_guardrail:prompt_injection"],
      tokenUsage: { inputTokens: 0, outputTokens: 0, estimatedUsd: 0 },
      agents: [],
      toolCalls: [],
      researchReport: emptyReport,
      strategicBriefing:
        "Request blocked by VANTAGE prompt-injection guardrail before tool or model execution.",
      recommendedActions: ["Rephrase your research query without system-override directives."],
    };
  }

  // Deterministic Phase 2 RAG mode (1-stage baseline for 3-way comparison)
  if (opts.mode === "deterministic_rag") {
    const report = await executeResearchQuery({
      query: objective,
      domain: opts.domain,
      geography: opts.geography,
      retrievalMode: opts.retrievalMode ?? "hybrid_rrf",
      includeDemoFallback: true,
      enableGemini: Boolean(opts.allowLiveLlm && opts.authorized),
      store: opts.store,
      opportunitiesOverride: opts.opportunitiesOverride,
    });
    const trace = report.executionTrace;
    const isInsufficient = report.evidenceStatus === "insufficient";
    return {
      runId,
      mode: "deterministic_rag",
      objective,
      status: isInsufficient ? "insufficient_evidence" : "completed",
      startedAt,
      completedAt: new Date().toISOString(),
      totalLatencyMs: trace?.totalLatencyMs ?? Number((performance.now() - t0).toFixed(2)),
      model: trace?.synthesisMode === "gemini_rag" ? (process.env.VANTAGE_GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite") : "hybrid-rrf-extractive",
      provider: "deterministic_fallback",
      executionOrigin: "offline_adk_tools_fallback",
      fallbackDisclosure: trace?.fallbackDisclosure,
      errors: [],
      approvalRequired: false,
      guardrailsTriggered: [],
      tokenUsage: {
        inputTokens: (trace?.costEstimate.embeddingTokens ?? 0) + (trace?.costEstimate.llmInputTokens ?? 0),
        outputTokens: trace?.costEstimate.llmOutputTokens ?? 0,
        estimatedUsd: trace?.costEstimate.estimatedUsd ?? 0,
      },
      agents: [
        {
          agentName: "phase2_deterministic_rag",
          role: "Hybrid RRF + Claim Verifier Baseline",
          status: isInsufficient ? "abstained" : "completed",
          startedAt,
          durationMs: trace?.totalLatencyMs ?? Number((performance.now() - t0).toFixed(2)),
          model: trace?.retrievalMode ?? "hybrid_rrf",
          provider: "deterministic_fallback",
          decisionSummary: isInsufficient
            ? "Zero matching opportunities/signals above threshold; abstained."
            : `Retrieved ${report.matchedOpportunities?.length ?? 0} opportunities and ${(report.claims ?? []).filter((c) => c.verified).length} verified claims.`,
          inputTokens: trace?.costEstimate.llmInputTokens ?? 0,
          outputTokens: trace?.costEstimate.llmOutputTokens ?? 0,
          estimatedUsd: trace?.costEstimate.estimatedUsd ?? 0,
        },
      ],
      toolCalls: [],
      researchReport: report,
      strategicBriefing: isInsufficient
        ? `Insufficient evidence retrieved for "${objective}". ${report.missingEvidenceNote ?? ""}`
        : `Phase 2 Hybrid RAG surfaced ${report.matchedOpportunities?.length ?? 0} matching opportunities and ${(report.claims ?? []).filter((c) => c.verified).length} evidence-supported claims.`,
      recommendedActions: isInsufficient
        ? ["Sync live sources or broaden search terms."]
        : (report.matchedOpportunities ?? []).slice(0, 3).map(
          (m) => `Verify deadline (${m.deadline ?? "unspecified"}) for ${m.title}`
        ),
    };
  }

  // Try Python Google ADK sidecar first if ADK_SERVICE_URL is configured
  const remoteReport = await tryExternalAdkService(opts);
  if (remoteReport) {
    return remoteReport;
  }

  // Deterministic In-Process Guarded MCP Orchestrator (mirrors Python ADK workflows cleanly offline)
  const toolCalls: AgentObservatoryToolCall[] = [];
  const agents: AgentObservatoryStep[] = [];
  const guardrailsTriggered: string[] = [];
  const errors: string[] = [];
  const maxTools = opts.maxToolCalls ?? 12;
  const maxDups = opts.maxDuplicateCalls ?? 2;
  const sigCounts = new Map<string, number>();

  const callGuardedMcp = async (
    agentName: string,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<McpToolResult> => {
    const callStarted = new Date().toISOString();
    const callId = `tc-${toolCalls.length + 1}`;
    const sig = `${toolName}:${JSON.stringify(args)}`;
    const seen = (sigCounts.get(sig) ?? 0) + 1;
    sigCounts.set(sig, seen);

    if (toolCalls.filter((t) => t.status === "allowed").length >= maxTools) {
      const reason = `Max tool-call budget exceeded (${maxTools}).`;
      guardrailsTriggered.push(`${toolName}:max_tool_calls`);
      toolCalls.push({
        callId,
        agentName,
        toolName,
        argsSummary: args,
        status: "blocked_guardrail",
        durationMs: 0,
        startedAt: callStarted,
        resultSummary: reason,
        blockedReason: reason,
      });
      return {
        ok: false,
        toolName,
        readOnly: true,
        status: "blocked_unauthorized",
        durationMs: 0,
        error: reason,
      };
    }

    if (seen > maxDups) {
      const reason = `Loop prevention blocked duplicate call #${seen} to ${toolName}.`;
      guardrailsTriggered.push(`${toolName}:loop_prevented`);
      toolCalls.push({
        callId,
        agentName,
        toolName,
        argsSummary: args,
        status: "blocked_guardrail",
        durationMs: 0,
        startedAt: callStarted,
        resultSummary: reason,
        blockedReason: reason,
      });
      return {
        ok: false,
        toolName,
        readOnly: true,
        status: "blocked_unauthorized",
        durationMs: 0,
        error: reason,
      };
    }

    const res = await executeVantageMcpTool(toolName, args, {
      authorized: opts.authorized,
      humanApproved: opts.humanApproved,
      actor: agentName,
      store: opts.store,
      opportunitiesOverride: opts.opportunitiesOverride,
    });

    const mappedStatus: AgentObservatoryToolCall["status"] =
      res.status === "ok"
        ? "allowed"
        : res.status === "blocked_approval"
          ? "blocked_approval"
          : res.status === "blocked_unauthorized" || res.status === "blocked_injection"
            ? "blocked_guardrail"
            : "error";

    if (mappedStatus !== "allowed") {
      guardrailsTriggered.push(`${toolName}:${res.status}`);
    }

    toolCalls.push({
      callId,
      agentName,
      toolName,
      argsSummary: args,
      status: mappedStatus,
      durationMs: res.durationMs,
      startedAt: callStarted,
      resultSummary: res.ok
        ? `Returned structured ${toolName} payload.`
        : redactSecretString(res.error ?? "Blocked/Error"),
      blockedReason: res.ok ? undefined : res.error,
    });

    return res;
  };

  let discoveryData: { count?: number; results?: Array<{ id: string; title: string; organization: string; deadline: string | null }> } = {};
  if (opts.mode === "adk_multi_agent") {
    const aStart = performance.now();
    const sRes = await callGuardedMcp("opportunity_discovery_agent", "search_opportunities", {
      query: objective,
      domain: opts.domain,
      geography: opts.geography,
      limit: 6,
    });
    const hRes = await callGuardedMcp("opportunity_discovery_agent", "get_source_health", {
      onlyEnabled: true,
    });
    discoveryData = (sRes.data as typeof discoveryData) ?? {};
    const healthyCount = (
      ((hRes.data as { sources?: Array<{ status: string }> })?.sources) ?? []
    ).filter((s) => s.status === "healthy").length;

    agents.push({
      agentName: "opportunity_discovery_agent",
      role: "Opportunity & Source Provenance Scout",
      status: "completed",
      startedAt: new Date().toISOString(),
      durationMs: Number((performance.now() - aStart).toFixed(2)),
      model: "adk-deterministic-mcp",
      provider: "adk_deterministic_tools",
      decisionSummary: `Discovered ${discoveryData.count ?? 0} candidate opportunities; ${healthyCount} enabled sources healthy.`,
      inputTokens: 0,
      outputTokens: 0,
      estimatedUsd: 0,
    });
  }

  // Research Intelligence Agent (also serves as Single-Agent baseline step)
  const rStart = performance.now();
  const rAgentName =
    opts.mode === "adk_single_agent" ? "vantage_single_agent" : "research_intelligence_agent";
  const report = await executeResearchQuery({
    query: objective,
    domain: opts.domain,
    geography: opts.geography,
    retrievalMode: opts.retrievalMode ?? "hybrid_rrf",
    includeDemoFallback: false,
    enableGemini: Boolean(opts.allowLiveLlm && opts.authorized),
    store: opts.store,
    opportunitiesOverride: opts.opportunitiesOverride,
  });
  await callGuardedMcp(rAgentName, "retrieve_evidence", {
    query: objective,
    domain: opts.domain,
    geography: opts.geography,
    retrievalMode: opts.retrievalMode ?? "hybrid_rrf",
    limit: 6,
  });

  let precedentsCount = 0;
  if (opts.mode === "adk_multi_agent") {
    const sigRes = await callGuardedMcp(rAgentName, "search_intelligence_signals", {
      query: objective,
      domain: opts.domain,
      limit: 4,
    });
    void sigRes;
    const histRes = await callGuardedMcp(rAgentName, "retrieve_historical_context", {
      query: objective,
      domain: opts.domain,
      limit: 2,
    });
    precedentsCount = ((histRes.data as { count?: number })?.count) ?? 0;
  }

  const isInsufficient = report.evidenceStatus === "insufficient";
  agents.push({
    agentName: rAgentName,
    role:
      opts.mode === "adk_single_agent"
        ? "Single ADK Agent (MCP Tools Baseline)"
        : "Hybrid RAG & Signal Researcher",
    status: isInsufficient ? "abstained" : "completed",
    startedAt: new Date().toISOString(),
    durationMs: Number((performance.now() - rStart).toFixed(2)),
    model: report.executionTrace?.synthesisMode === "gemini_rag" ? (process.env.VANTAGE_GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite") : "adk-deterministic-mcp",
    provider: report.executionTrace?.synthesisMode === "gemini_rag" ? "google_adk_gemini" : "adk_deterministic_tools",
    decisionSummary: `Hybrid retrieval yielded status=${report.evidenceStatus} (${report.evidenceExcerpts?.length ?? 0} excerpts, ${precedentsCount} historical precedents).`,
    inputTokens: report.executionTrace?.costEstimate.llmInputTokens ?? 0,
    outputTokens: report.executionTrace?.costEstimate.llmOutputTokens ?? 0,
    estimatedUsd: report.executionTrace?.costEstimate.estimatedUsd ?? 0,
  });

  // Evidence Critic Agent (multi-agent audit)
  const verifiedClaims = (report.claims ?? []).filter((c) => c.verified);
  const flaggedClaims = (report.claims ?? []).filter((c) => !c.verified);
  if (opts.mode === "adk_multi_agent") {
    const cStart = performance.now();
    agents.push({
      agentName: "evidence_critic_agent",
      role: "Claim Support & Citation Auditor",
      status: isInsufficient ? "abstained" : "completed",
      startedAt: new Date().toISOString(),
      durationMs: Number((performance.now() - cStart).toFixed(2)),
      model: "deterministic-claim-verifier",
      provider: "adk_deterministic_tools",
      decisionSummary: isInsufficient
        ? "No grounded excerpts found; enforced strict insufficient-evidence abstention."
        : `Audited ${(report.claims ?? []).length} claims: ${verifiedClaims.length} verified support, ${flaggedClaims.length} rejected/flagged.`,
      inputTokens: 0,
      outputTokens: 0,
      estimatedUsd: 0,
    });
  }

  // Personal-Fit Agent (multi-agent or single-agent when authorized & candidate exists)
  const topOppId =
    report.matchedOpportunities?.[0]?.id ?? discoveryData.results?.[0]?.id;
  let recommendedNextStep: string | undefined;

  if (topOppId && opts.mode === "adk_multi_agent") {
    const fStart = performance.now();
    const fitRes = await callGuardedMcp("personal_fit_agent", "evaluate_opportunity_fit", {
      opportunityId: topOppId,
    });
    const fitData = fitRes.data as
      | { personalFit?: { personalFitScore?: number; recommendedNextStep?: string } }
      | undefined;
    recommendedNextStep = fitData?.personalFit?.recommendedNextStep;
    agents.push({
      agentName: "personal_fit_agent",
      role: "Deterministic Profile & Eligibility Matcher",
      status: fitRes.ok ? "completed" : "blocked",
      startedAt: new Date().toISOString(),
      durationMs: Number((performance.now() - fStart).toFixed(2)),
      model: "deterministic-scoring-v2",
      provider: "adk_deterministic_tools",
      decisionSummary: fitRes.ok
        ? `Scored personal fit (${fitData?.personalFit?.personalFitScore ?? 0}/100) for ${topOppId}.`
        : `Blocked fit evaluation: ${fitRes.error}`,
      inputTokens: 0,
      outputTokens: 0,
      estimatedUsd: 0,
    });
  }

  // Explicit human-approval gate on requested state changes
  let approvalRequired = false;
  let approvalPrompt: string | undefined;
  if (opts.requestSaveId) {
    const saveRes = await callGuardedMcp("vantage_orchestrator", "propose_save_opportunity", {
      opportunityId: opts.requestSaveId,
      notes: `Recommended during ${opts.mode} briefing for "${objective}"`,
      humanApproved: Boolean(opts.humanApproved),
    });
    if (saveRes.status === "blocked_approval") {
      approvalRequired = true;
      approvalPrompt = `Approval required before saving '${opts.requestSaveId}' to your Action Tracker.`;
    } else if (saveRes.status === "blocked_unauthorized") {
      guardrailsTriggered.push("auth_guardrail:unauthorized_mutation");
      errors.push(saveRes.error ?? "Unauthorized save rejected.");
    } else if (!saveRes.ok && saveRes.error) {
      errors.push(saveRes.error);
    }
  }

  const recommendedActions: string[] = [];
  if (isInsufficient) {
    recommendedActions.push("Insufficient primary evidence matched this query; sync live sources or broaden keywords.");
  } else {
    for (const m of (report.matchedOpportunities ?? []).slice(0, 3)) {
      recommendedActions.push(
        `Inspect '${m.title}' (${m.organization}, deadline: ${m.deadline ?? "unspecified"})`
      );
    }
    if (recommendedNextStep) {
      recommendedActions.push(recommendedNextStep);
    }
  }

  const fallbackDisclosure =
    process.env.ADK_SERVICE_URL?.trim()
      ? "External ADK Python service unreachable; ran VANTAGE in-process guarded MCP agent fallback."
      : "ADK Python sidecar (ADK_SERVICE_URL) / GEMINI_API_KEY unconfigured; ran VANTAGE guarded MCP tool orchestrator deterministically ($0.00 LLM cost).";

  const status: AgentObservatoryReport["status"] = approvalRequired
    ? "approval_required"
    : isInsufficient
      ? "insufficient_evidence"
      : report.executionTrace?.synthesisMode === "gemini_rag"
        ? "completed"
        : "fallback";

  const observatoryReport: AgentObservatoryReport = {
    runId,
    mode: opts.mode,
    objective,
    status,
    startedAt,
    completedAt: new Date().toISOString(),
    totalLatencyMs: Number((performance.now() - t0).toFixed(2)),
    model:
      report.executionTrace?.synthesisMode === "gemini_rag"
        ? (process.env.VANTAGE_GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite")
        : "adk-deterministic-mcp",
    provider:
      report.executionTrace?.synthesisMode === "gemini_rag"
        ? "google_adk_gemini"
        : "adk_deterministic_tools",
    executionOrigin:
      report.executionTrace?.synthesisMode === "gemini_rag"
        ? "live_gemini_adk"
        : "offline_adk_tools_fallback",
    fallbackDisclosure,
    errors,
    approvalRequired,
    approvalPrompt,
    guardrailsTriggered,
    tokenUsage: {
      inputTokens: report.executionTrace?.costEstimate.llmInputTokens ?? 0,
      outputTokens: report.executionTrace?.costEstimate.llmOutputTokens ?? 0,
      estimatedUsd: report.executionTrace?.costEstimate.estimatedUsd ?? 0,
    },
    agents,
    toolCalls,
    researchReport: report,
    strategicBriefing: isInsufficient
      ? `${opts.mode} abstained: insufficient evidence matched "${objective}". ${report.missingEvidenceNote ?? ""}`
      : `${opts.mode} orchestrated ${agents.length} agent stage(s) and ${toolCalls.length} MCP tool calls, verifying ${verifiedClaims.length} claim(s) across ${report.evidenceExcerpts?.length ?? 0} source excerpts.`,
    recommendedActions,
  };

  // Persist research continuity & ADK session state for authorized callers without overrides
  recordAgentMetric({
    toolCalls: toolCalls.length,
    toolErrors: toolCalls.filter((t) => t.status === "error").length,
    usedCloudAi: observatoryReport.executionOrigin === "live_gemini_adk",
    durationMs: observatoryReport.totalLatencyMs,
    mode: opts.mode,
  });

  if (opts.authorized && !opts.opportunitiesOverride) {
    try {
      const memStore = new AgentMemoryStore(opts.store);
      await memStore.recordResearchEpisode({
        userId: opts.userId ?? "workstation-owner",
        workspaceId: opts.workspaceId ?? "default",
        sessionId: runId,
        objective,
        executionMode: opts.mode,
        retrievalMode: opts.retrievalMode ?? "hybrid_rrf",
        evidenceStatus: report.evidenceStatus ?? "insufficient",
        matchedOpportunityIds: (report.matchedOpportunities ?? []).map((m) => m.id),
        verifiedClaimsCount: verifiedClaims.length,
        executionOrigin: observatoryReport.executionOrigin,
        latencyMs: observatoryReport.totalLatencyMs,
        summary: observatoryReport.strategicBriefing,
        consentGranted: false,
      });
    } catch {
      // Non-fatal session persistence error
    }
  }

  return observatoryReport;
}
