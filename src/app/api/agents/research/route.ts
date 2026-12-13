import { NextRequest, NextResponse } from "next/server";
import { executeAgenticResearch } from "@/lib/agents/orchestrator";
import {
  checkRateLimit,
  getClientIdentifier,
  resolveServerOperatorIdentity,
  verifyWorkstationAuthorization,
} from "@/lib/security/auth";
import { checkAiExecutionBudgetAsync } from "@/lib/security/budget";
import { sanitizeExternalText } from "@/lib/security/sanitize";
import type { AgentExecutionMode, DomainType, RetrievalMode } from "@/types";

const ALLOWED_AGENT_MODES = new Set<AgentExecutionMode>([
  "deterministic_rag",
  "adk_single_agent",
  "adk_multi_agent",
]);

const ALLOWED_RETRIEVAL_MODES = new Set<RetrievalMode>([
  "bm25",
  "semantic",
  "hybrid_rrf",
  "hybrid_reranked",
  "graph_rag",
]);

interface AgentResearchRequestBody {
  objective?: string;
  query?: string;
  mode?: AgentExecutionMode;
  domain?: DomainType | "All";
  geography?: string;
  retrievalMode?: RetrievalMode;
  humanApproved?: boolean;
  requestSaveId?: string;
  allowLiveLlm?: boolean;
}

export async function POST(request: NextRequest) {
  try {
    const rate = checkRateLimit(`agent:${getClientIdentifier(request)}`, 20, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Agent execution rate limit exceeded. Try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
      );
    }

    const body = (await request.json().catch(() => null)) as AgentResearchRequestBody | null;
    const rawObjective = (body?.objective ?? body?.query ?? "").trim();
    const objective = sanitizeExternalText(rawObjective, 400);

    if (!objective || objective.length < 2) {
      return NextResponse.json(
        { error: "Research objective / query is required (minimum 2 characters)" },
        { status: 400 }
      );
    }

    const mode: AgentExecutionMode =
      body?.mode && ALLOWED_AGENT_MODES.has(body.mode) ? body.mode : "adk_multi_agent";

    const retrievalMode: RetrievalMode =
      body?.retrievalMode && ALLOWED_RETRIEVAL_MODES.has(body.retrievalMode)
        ? body.retrievalMode
        : "hybrid_rrf";

    const auth = verifyWorkstationAuthorization(request);
    const identity = resolveServerOperatorIdentity(request, auth);
    if (body?.requestSaveId && !auth.authorized) {
      return NextResponse.json(
        { error: auth.reason ?? "Authentication required for state-changing opportunity save requests." },
        { status: 401 }
      );
    }
    if (!identity.ok && identity.status === 403) {
      return NextResponse.json({ error: identity.error }, { status: 403 });
    }

    const budget = await checkAiExecutionBudgetAsync(0.02);
    const allowLiveLlm = Boolean((body?.allowLiveLlm ?? true) && auth.authorized && budget.allowed);

    const observatory = await executeAgenticResearch({
      objective: rawObjective,
      mode,
      domain: body?.domain,
      geography: body?.geography,
      retrievalMode,
      authorized: auth.authorized,
      humanApproved: Boolean(body?.humanApproved),
      requestSaveId: body?.requestSaveId
        ? sanitizeExternalText(body.requestSaveId, 120)
        : undefined,
      allowLiveLlm,
      userId: identity.ok ? identity.userId : undefined,
      workspaceId: identity.ok ? identity.workspaceId : undefined,
    });

    if (!budget.allowed && observatory.fallbackDisclosure) {
      observatory.fallbackDisclosure = `${budget.reason} ${observatory.fallbackDisclosure}`;
    }

    return NextResponse.json({
      observatory,
      report: observatory.researchReport,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Agentic research execution failed: ${message}` },
      { status: 500 }
    );
  }
}
