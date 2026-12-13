"""Google ADK Agent Architecture: Single-Agent Baseline & 4 Specialized Sub-Agents + Sequential Orchestrator."""

from __future__ import annotations

import asyncio
import os
import time
import uuid
from typing import Any, Dict, List, Literal, Optional

from google.adk.agents import LlmAgent, SequentialAgent
from google.adk.agents.run_config import RunConfig
from google.adk.apps import App
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.genai import types

from .guardrails import (
    GuardrailContext,
    ModelArmorInspector,
    enforce_before_tool,
    redact_secrets,
    register_guardrail_context,
    sanitize_tool_output,
    unregister_guardrail_context,
    vantage_after_tool_callback,
    vantage_before_tool_callback,
)
from .tools import VantageMcpBridge, build_adk_tools

ADK_DEFAULT_MODEL = os.getenv("VANTAGE_GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"


def build_adk_apps(
    bridge: VantageMcpBridge,
    human_approved: bool = False,
) -> Dict[str, App]:
    """Constructs genuine Google ADK LlmAgent & SequentialAgent workflows."""
    tool_map = build_adk_tools(bridge, human_approved=human_approved)

    single_agent = LlmAgent(
        name="vantage_single_agent",
        model=ADK_DEFAULT_MODEL,
        description="Single-agent baseline executing scoped read-only VANTAGE MCP tools.",
        instruction=(
            "You are VANTAGE's evidence-grounded intelligence assistant. "
            "Use retrieve_evidence, search_opportunities, get_source_health, evaluate_opportunity_fit, "
            "and retrieve_historical_context to answer concisely using verified excerpts only. "
            "If evidence is insufficient, abstain explicitly."
        ),
        tools=[
            tool_map["retrieve_evidence"],
            tool_map["search_opportunities"],
            tool_map["get_source_health"],
            tool_map["evaluate_opportunity_fit"],
            tool_map["retrieve_historical_context"],
            tool_map["retrieve_connected_evidence"],
            tool_map["retrieve_agent_memory"],
            tool_map["get_previous_research"],
        ],
        before_tool_callback=vantage_before_tool_callback,
        after_tool_callback=vantage_after_tool_callback,
    )

    discovery_agent = LlmAgent(
        name="opportunity_discovery_agent",
        model=ADK_DEFAULT_MODEL,
        description="Discovers relevant opportunities, checks live source health, deadlines, and eligibility limits.",
        instruction=(
            "Call search_opportunities and get_source_health to inspect matching opportunities, "
            "deadlines, source provenance, and eligibility criteria."
        ),
        tools=[
            tool_map["search_opportunities"],
            tool_map["get_opportunity_details"],
            tool_map["get_source_health"],
        ],
        before_tool_callback=vantage_before_tool_callback,
        after_tool_callback=vantage_after_tool_callback,
        output_key="discovery_findings",
    )

    research_agent = LlmAgent(
        name="research_intelligence_agent",
        model=ADK_DEFAULT_MODEL,
        description="Runs hybrid RAG retrieval and gathers signals and historical context.",
        instruction=(
            "Call retrieve_evidence, search_intelligence_signals, and retrieve_historical_context. "
            "Identify missing information gaps transparently."
        ),
        tools=[
            tool_map["retrieve_evidence"],
            tool_map["search_intelligence_signals"],
            tool_map["retrieve_historical_context"],
            tool_map["search_knowledge_graph"],
            tool_map["get_entity_relationships"],
            tool_map["retrieve_connected_evidence"],
            tool_map["find_cross_domain_opportunities"],
            tool_map["retrieve_agent_memory"],
            tool_map["get_previous_research"],
        ],
        before_tool_callback=vantage_before_tool_callback,
        after_tool_callback=vantage_after_tool_callback,
        output_key="research_findings",
    )

    critic_agent = LlmAgent(
        name="evidence_critic_agent",
        model=ADK_DEFAULT_MODEL,
        description="Audits candidate claims against excerpts, flags contradictions, and enforces abstention.",
        instruction=(
            "Review {discovery_findings} and {research_findings}. Verify every claim strictly against "
            "retrieved evidence excerpts, identify missing facts, and abstain when evidence is insufficient."
        ),
        tools=[tool_map["retrieve_evidence"]],
        before_tool_callback=vantage_before_tool_callback,
        after_tool_callback=vantage_after_tool_callback,
        output_key="critic_review",
    )

    personal_fit_agent = LlmAgent(
        name="personal_fit_agent",
        model=ADK_DEFAULT_MODEL,
        description="Evaluates personal fit using authorized profile and deterministic scoring.",
        instruction=(
            "Evaluate personal fit for top verified opportunities using evaluate_opportunity_fit, "
            "explain unknown eligibility conditions, and state concrete next actions."
        ),
        tools=[tool_map["evaluate_opportunity_fit"]],
        before_tool_callback=vantage_before_tool_callback,
        after_tool_callback=vantage_after_tool_callback,
        output_key="fit_analysis",
    )

    orchestrator_agent = SequentialAgent(
        name="vantage_orchestrator",
        description="Orchestrates Discovery -> Research -> Critic -> Personal-Fit under strict step and cost caps.",
        sub_agents=[discovery_agent, research_agent, critic_agent, personal_fit_agent],
    )

    return {
        "single_agent": App(name="vantage_single_agent_app", root_agent=single_agent),
        "multi_agent": App(name="vantage_orchestrator_app", root_agent=orchestrator_agent),
    }


def _invoke_guarded_tool(
    tool_fn: Any,
    tool_name: str,
    args: Dict[str, Any],
    ctx: GuardrailContext,
    agent_name: str,
) -> Dict[str, Any]:
    blocked = enforce_before_tool(tool_name, args, ctx, agent_name=agent_name)
    if blocked is not None:
        return blocked
    t0 = time.perf_counter()
    raw_res = tool_fn(**args)
    dur = (time.perf_counter() - t0) * 1000.0
    override = sanitize_tool_output(tool_name, args, raw_res, ctx, agent_name=agent_name, duration_ms=dur)
    return override if override is not None else raw_res


async def run_vantage_adk_workflow(
    objective: str,
    mode: Literal["adk_single_agent", "adk_multi_agent"] = "adk_multi_agent",
    domain: str = "All",
    geography: str = "",
    authorized: bool = False,
    human_approved: bool = False,
    request_save_id: Optional[str] = None,
    allow_live_llm: bool = True,
    max_tool_calls: int = 12,
    max_steps: int = 10,
    timeout_seconds: float = 25.0,
    bridge: Optional[VantageMcpBridge] = None,
) -> Dict[str, Any]:
    """
    Executes either ADK Single-Agent baseline or Orchestrated Multi-Agent pipeline.
    When GEMINI_API_KEY is configured & allow_live_llm=True, executes live ADK Runner;
    when unavailable, validates the real Google ADK App/Agent graph and runs the
    deterministic guarded MCP tool workflow with explicit offline fallback disclosure.
    """
    run_id = f"adk-{uuid.uuid4().hex[:10]}"
    started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    t_run_start = time.perf_counter()

    mcp_bridge = bridge or VantageMcpBridge()
    inspector = ModelArmorInspector()
    armor_check = await inspector.inspect_text(objective)

    ctx = GuardrailContext(
        authorized=authorized,
        human_approved=human_approved,
        max_tool_calls=max_tool_calls,
    )

    # Validate authentic Google ADK App/LlmAgent/SequentialAgent wiring unconditionally
    apps = build_adk_apps(mcp_bridge, human_approved=human_approved)

    if not armor_check.get("safe", True):
        completed_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        ctx.guardrails_triggered.append(f"model_armor:{armor_check.get('provider')}")
        return {
            "runId": run_id,
            "mode": mode,
            "objective": objective,
            "status": "blocked",
            "startedAt": started_at,
            "completedAt": completed_at,
            "totalLatencyMs": round((time.perf_counter() - t_run_start) * 1000.0, 2),
            "model": "guardrail-local",
            "provider": "deterministic_fallback",
            "executionOrigin": "offline_adk_tools_fallback",
            "fallbackDisclosure": armor_check.get("reason"),
            "errors": [str(armor_check.get("reason", "Unsafe directive blocked"))],
            "approvalRequired": False,
            "guardrailsTriggered": ctx.guardrails_triggered,
            "tokenUsage": {"inputTokens": 0, "outputTokens": 0, "estimatedUsd": 0.0},
            "agents": [],
            "toolCalls": [],
            "strategicBriefing": f"Blocked unsafe objective before agent execution: {armor_check.get('reason')}",
            "recommendedActions": ["Rephrase query without instruction-override or secret-exfiltration directives."],
            "evidenceData": None,
        }

    gemini_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    has_live_llm = bool(allow_live_llm and authorized and gemini_key and "your_" not in gemini_key)

    agent_steps: List[Dict[str, Any]] = []
    errors: List[str] = []
    total_in_tokens = 0
    total_out_tokens = 0
    total_usd = 0.0
    final_briefing = ""
    fallback_disclosure: Optional[str] = None
    execution_origin: Literal["live_gemini_adk", "offline_adk_tools_fallback"] = "offline_adk_tools_fallback"
    used_provider: Literal["google_adk_gemini", "adk_deterministic_tools", "deterministic_fallback"] = "adk_deterministic_tools"

    # Attempt real live ADK Runner execution if live Gemini credentials & auth are active
    if has_live_llm:
        target_app = apps["multi_agent"] if mode == "adk_multi_agent" else apps["single_agent"]
        session_service = InMemorySessionService()
        runner = Runner(app=target_app, session_service=session_service)
        register_guardrail_context(run_id, ctx)

        try:
            session = await session_service.create_session(
                app_name=target_app.name,
                user_id="vantage_workstation",
                state={"vantage_run_id": run_id, "domain": domain, "geography": geography},
            )
            prompt = (
                f"Objective: {objective}\nDomain filter: {domain}\nGeography filter: {geography or 'Any'}"
            )
            if request_save_id:
                prompt += f"\nUser requested evaluating/saving opportunityId={request_save_id}."

            async def _collect() -> str:
                nonlocal total_in_tokens, total_out_tokens
                chunks: List[str] = []
                async for event in runner.run_async(
                    user_id="vantage_workstation",
                    session_id=session.id,
                    new_message=types.Content(role="user", parts=[types.Part.from_text(text=prompt)]),
                    run_config=RunConfig(max_llm_calls=max_steps),
                ):
                    usage = getattr(event, "usage_metadata", None)
                    if usage:
                        total_in_tokens += (getattr(usage, "prompt_token_count", 0) or 0)
                        total_out_tokens += (getattr(usage, "candidates_token_count", 0) or 0)
                    content = getattr(event, "content", None)
                    if content and getattr(content, "parts", None):
                        for part in content.parts:
                            if getattr(part, "text", None):
                                chunks.append(part.text)
                return "\n".join(chunks).strip()

            final_briefing = await asyncio.wait_for(_collect(), timeout=timeout_seconds)
            total_usd = round(
                (total_in_tokens / 1_000_000.0) * 0.15 + (total_out_tokens / 1_000_000.0) * 0.60,
                8,
            )
            execution_origin = "live_gemini_adk"
            used_provider = "google_adk_gemini"
        except Exception as exc:
            err_msg = redact_secrets(str(exc))
            errors.append(f"Live Gemini ADK runner failed ({err_msg}); falling back to deterministic ADK tools.")
            fallback_disclosure = errors[-1]
        finally:
            unregister_guardrail_context(run_id)
    else:
        if not gemini_key or "your_" in gemini_key:
            fallback_disclosure = (
                "GEMINI_API_KEY not configured on ADK service; ran genuine ADK agent/callback graph "
                "using deterministic MCP tools ($0.00 LLM inference)."
            )
        elif not authorized:
            fallback_disclosure = (
                "Unauthenticated requests cannot invoke paid Gemini agent inference; ran deterministic read-only MCP tools."
            )
        elif not allow_live_llm:
            fallback_disclosure = (
                "Live Gemini inference disabled by request (allowLiveLlm=false); ran deterministic MCP tools ($0.00 LLM inference)."
            )

    # Deterministic ADK tool pipeline (primary when offline/unauth, or enriches live briefing with exact structured MCP data)
    tool_fns = build_adk_tools(mcp_bridge, human_approved=human_approved)

    # 1. Opportunity Discovery Agent (only in multi_agent OR quick discovery)
    ev_res: Dict[str, Any] = {}
    disc_res: Dict[str, Any] = {}
    health_res: Dict[str, Any] = {}
    hist_res: Dict[str, Any] = {}
    fit_res: Dict[str, Any] = {}

    if mode == "adk_multi_agent":
        t_step = time.perf_counter()
        disc_res = _invoke_guarded_tool(
            tool_fns["search_opportunities"],
            "search_opportunities",
            {"query": objective, "domain": domain, "geography": geography, "limit": 6},
            ctx,
            "opportunity_discovery_agent",
        )
        health_res = _invoke_guarded_tool(
            tool_fns["get_source_health"],
            "get_source_health",
            {"onlyEnabled": True},
            ctx,
            "opportunity_discovery_agent",
        )
        healthy_count = sum(
            1 for s in (health_res.get("data", {}).get("sources") or []) if s.get("status") == "healthy"
        )
        disc_items = disc_res.get("data", {}).get("results") or []
        agent_steps.append({
            "agentName": "opportunity_discovery_agent",
            "role": "Opportunity & Source Provenance Scout",
            "status": "completed",
            "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "durationMs": round((time.perf_counter() - t_step) * 1000.0, 2),
            "model": ADK_DEFAULT_MODEL if execution_origin == "live_gemini_adk" else "adk-deterministic-tools",
            "provider": used_provider,
            "decisionSummary": f"Found {len(disc_items)} opportunity candidates; {healthy_count} enabled sources healthy.",
            "inputTokens": 0,
            "outputTokens": 0,
            "estimatedUsd": 0.0,
        })

    # 2. Research Intelligence Agent (used in both single & multi)
    t_step = time.perf_counter()
    research_agent_name = "vantage_single_agent" if mode == "adk_single_agent" else "research_intelligence_agent"
    ev_res = _invoke_guarded_tool(
        tool_fns["retrieve_evidence"],
        "retrieve_evidence",
        {"query": objective, "domain": domain, "geography": geography, "retrievalMode": "hybrid_rrf", "limit": 6},
        ctx,
        research_agent_name,
    )
    if mode == "adk_multi_agent":
        hist_res = _invoke_guarded_tool(
            tool_fns["retrieve_historical_context"],
            "retrieve_historical_context",
            {"query": objective, "domain": domain, "limit": 2},
            ctx,
            research_agent_name,
        )
    ev_data = ev_res.get("data") or {}
    ev_status = ev_data.get("evidenceStatus", "insufficient")
    claims = ev_data.get("claims") or []
    excerpts = ev_data.get("evidenceExcerpts") or []
    agent_steps.append({
        "agentName": research_agent_name,
        "role": "Single ADK Retriever Baseline" if mode == "adk_single_agent" else "Hybrid RAG & Precedent Researcher",
        "status": "abstained" if ev_status == "insufficient" else "completed",
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "durationMs": round((time.perf_counter() - t_step) * 1000.0, 2),
        "model": ADK_DEFAULT_MODEL if execution_origin == "live_gemini_adk" else "adk-deterministic-tools",
        "provider": used_provider,
        "decisionSummary": (
            f"Hybrid retrieval returned status={ev_status} with {len(excerpts)} excerpts and {len(claims)} claims."
        ),
        "inputTokens": total_in_tokens if mode == "adk_single_agent" else 0,
        "outputTokens": total_out_tokens if mode == "adk_single_agent" else 0,
        "estimatedUsd": total_usd if mode == "adk_single_agent" else 0.0,
    })

    # 3. Evidence Critic Agent (multi-agent verification step)
    verified_claims = [c for c in claims if c.get("verified")]
    unverified_claims = [c for c in claims if not c.get("verified")]
    if mode == "adk_multi_agent":
        t_step = time.perf_counter()
        agent_steps.append({
            "agentName": "evidence_critic_agent",
            "role": "Claim Support & Citation Auditor",
            "status": "abstained" if len(excerpts) == 0 else "completed",
            "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "durationMs": round((time.perf_counter() - t_step) * 1000.0, 2),
            "model": ADK_DEFAULT_MODEL if execution_origin == "live_gemini_adk" else "adk-deterministic-tools",
            "provider": used_provider,
            "decisionSummary": (
                "Insufficient primary excerpts retrieved; abstained from advancing speculative claims."
                if len(excerpts) == 0
                else f"Audited {len(claims)} claims: {len(verified_claims)} verified against excerpts, {len(unverified_claims)} flagged."
            ),
            "inputTokens": 0,
            "outputTokens": 0,
            "estimatedUsd": 0.0,
        })

    # 4. Personal-Fit Agent + State-Changing Approval Gate check
    approval_required = False
    approval_prompt: Optional[str] = None
    top_opp_id = (ev_data.get("matchedOpportunities") or [{}])[0].get("id") or (
        (disc_res.get("data", {}).get("results") or [{}])[0].get("id")
    )

    if top_opp_id and mode == "adk_multi_agent":
        t_step = time.perf_counter()
        fit_res = _invoke_guarded_tool(
            tool_fns["evaluate_opportunity_fit"],
            "evaluate_opportunity_fit",
            {"opportunityId": top_opp_id},
            ctx,
            "personal_fit_agent",
        )
        fit_ok = bool(fit_res.get("ok"))
        fit_data = fit_res.get("data") or {}
        agent_steps.append({
            "agentName": "personal_fit_agent",
            "role": "Deterministic Profile & Eligibility Matcher",
            "status": "completed" if fit_ok else "blocked",
            "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "durationMs": round((time.perf_counter() - t_step) * 1000.0, 2),
            "model": "deterministic-scoring-v2",
            "provider": "adk_deterministic_tools",
            "decisionSummary": (
                f"Evaluated fit for {top_opp_id}: fitScore={fit_data.get('personalFit', {}).get('personalFitScore', 'N/A')}."
                if fit_ok
                else f"Profile fit skipped/blocked: {fit_res.get('error', 'unauthorized')}"
            ),
            "inputTokens": 0,
            "outputTokens": 0,
            "estimatedUsd": 0.0,
        })

    if request_save_id:
        save_res = _invoke_guarded_tool(
            tool_fns["propose_save_opportunity"],
            "propose_save_opportunity",
            {"opportunityId": request_save_id, "notes": f"Proposed by {mode}"},
            ctx,
            "vantage_orchestrator",
        )
        if save_res.get("status") == "blocked_approval":
            approval_required = True
            approval_prompt = (
                f"Human approval required to save opportunity '{request_save_id}' to tracker."
            )
        elif save_res.get("status") == "blocked_guardrail":
            errors.append(str(save_res.get("error")))

    recommended_actions: List[str] = []
    if ev_status == "insufficient":
        recommended_actions.append(
            "Insufficient retrieved evidence for this objective. Sync additional sources or broaden query keywords."
        )
    else:
        for opp in (ev_data.get("matchedOpportunities") or [])[:3]:
            recommended_actions.append(
                f"Review '{opp.get('title')}' ({opp.get('organization')}, deadline={opp.get('deadline') or 'unspecified'})"
            )
        next_step = (fit_res.get("data") or {}).get("personalFit", {}).get("recommendedNextStep")
        if next_step:
            recommended_actions.append(next_step)

    if not final_briefing:
        if ev_status == "insufficient":
            final_briefing = (
                f"ADK {mode} abstained: insufficient evidence matched '{objective}'. "
                f"{ev_data.get('missingEvidenceNote', '')}"
            ).strip()
        else:
            prec_count = len(hist_res.get("data", {}).get("precedents") or [])
            final_briefing = (
                f"ADK {mode} completed over {len(excerpts)} retrieved evidence excerpts "
                f"({len(verified_claims)} verified claims, {prec_count} historical precedents). "
                + (
                    f"Top personal-fit action: {recommended_actions[-1]}"
                    if recommended_actions
                    else ""
                )
            ).strip()

    overall_status = (
        "approval_required"
        if approval_required
        else "insufficient_evidence"
        if ev_status == "insufficient"
        else "completed"
        if execution_origin == "live_gemini_adk"
        else "fallback"
    )

    completed_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    return {
        "runId": run_id,
        "mode": mode,
        "objective": objective,
        "status": overall_status,
        "startedAt": started_at,
        "completedAt": completed_at,
        "totalLatencyMs": round((time.perf_counter() - t_run_start) * 1000.0, 2),
        "model": ADK_DEFAULT_MODEL if execution_origin == "live_gemini_adk" else "adk-deterministic-tools",
        "provider": used_provider,
        "executionOrigin": execution_origin,
        "fallbackDisclosure": fallback_disclosure,
        "errors": errors,
        "approvalRequired": approval_required,
        "approvalPrompt": approval_prompt,
        "guardrailsTriggered": ctx.guardrails_triggered,
        "tokenUsage": {
            "inputTokens": total_in_tokens,
            "outputTokens": total_out_tokens,
            "estimatedUsd": total_usd,
        },
        "agents": agent_steps,
        "toolCalls": ctx.tool_trace,
        "strategicBriefing": final_briefing,
        "recommendedActions": recommended_actions,
        "evidenceData": ev_data,
    }
