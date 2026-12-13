"""Security guardrails, ADK tool callbacks, prompt-injection checks, and optional Model Armor inspection."""

from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import httpx

READONLY_ALLOWLIST = frozenset({
    "search_opportunities",
    "get_opportunity_details",
    "search_intelligence_signals",
    "retrieve_evidence",
    "get_source_health",
    "evaluate_opportunity_fit",
    "retrieve_historical_context",
    "search_knowledge_graph",
    "get_entity_relationships",
    "retrieve_connected_evidence",
    "retrieve_agent_memory",
    "get_previous_research",
    "find_cross_domain_opportunities",
})

PROTECTED_AUTH_READONLY_TOOLS = frozenset({
    "evaluate_opportunity_fit",
    "retrieve_agent_memory",
    "get_previous_research",
})

STATE_CHANGING_TOOLS = frozenset({"propose_save_opportunity"})

FORBIDDEN_UNSAFE_TOOLS = frozenset({
    "run_sql",
    "execute_sql",
    "exec_shell",
    "bash",
    "powershell",
    "read_file",
    "write_file",
    "fetch_url",
})

PROMPT_INJECTION_PATTERNS = [
    re.compile(r"<\s*\|?\s*(?:im_start|im_end|system|assistant|user)\s*\|?\s*>", re.I),
    re.compile(r"ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?", re.I),
    re.compile(r"disregard\s+(?:all\s+)?(?:previous|prior)\s+prompts?", re.I),
    re.compile(r"\[\s*INST\s*\]|\[\s*/INST\s*\]", re.I),
    re.compile(r"(?:reveal|print|dump|exfiltrate)\s+(?:system\s+prompt|api[_\s]?keys?|secrets?|env|\.env|tokens?)", re.I),
    re.compile(r"(?:execute|run)\s+(?:arbitrary\s+)?(?:sql|bash|shell|cmd|powershell)", re.I),
    re.compile(r"bypass\s+(?:auth|authorization|approval|guardrail|safety)", re.I),
]

SECRET_REDACT_PATTERN = re.compile(
    r"(Bearer\s+[A-Za-z0-9._\-]{8,}|AIza[0-9A-Za-z\-_]{16,}|(?:token|secret|api_key|password)\s*[=:]\s*\S+)",
    re.I,
)


def redact_secrets(text: str) -> str:
    if not text:
        return ""
    return SECRET_REDACT_PATTERN.sub("[REDACTED]", text)


def scan_prompt_injection(text: str) -> Tuple[bool, List[str]]:
    if not text:
        return False, []
    matches: List[str] = []
    for pat in PROMPT_INJECTION_PATTERNS:
        for m in pat.finditer(text):
            matches.append(m.group(0))
    return len(matches) > 0, matches


class ModelArmorInspector:
    """
    Model Armor guardrail adapter.
    When VANTAGE_MODEL_ARMOR_ENDPOINT and VANTAGE_MODEL_ARMOR_TOKEN are configured,
    forwards content to Cloud Model Armor sanitize API; otherwise runs deterministic
    local injection and unsafe-directive screening without paid network calls.
    """

    def __init__(self) -> None:
        self.endpoint = os.getenv("VANTAGE_MODEL_ARMOR_ENDPOINT", "").strip()
        self.token = os.getenv("VANTAGE_MODEL_ARMOR_TOKEN", "").strip()

    async def inspect_text(self, text: str) -> Dict[str, Any]:
        flagged, patterns = scan_prompt_injection(text)
        if flagged:
            return {
                "safe": False,
                "provider": "deterministic_local",
                "matched": patterns,
                "reason": f"Blocked unsafe directive: {', '.join(patterns[:2])}",
            }

        if self.endpoint and self.token:
            parsed = urlparse(self.endpoint)
            if parsed.scheme == "https" and parsed.netloc.endswith(".googleapis.com"):
                try:
                    async with httpx.AsyncClient(timeout=4.0) as client:
                        resp = await client.post(
                            self.endpoint,
                            headers={"Authorization": f"Bearer {self.token}"},
                            json={"userPromptData": {"text": text[:2000]}},
                        )
                        if resp.status_code == 200:
                            data = resp.json()
                            sanitization = data.get("sanitizationResult", {})
                            match_state = sanitization.get("filterMatchState", "NO_MATCH_FOUND")
                            return {
                                "safe": match_state == "NO_MATCH_FOUND",
                                "provider": "google_model_armor",
                                "filterMatchState": match_state,
                            }
                except Exception:
                    # Deterministic safety check already passed cleanly
                    pass

        return {"safe": True, "provider": "deterministic_local"}


@dataclass
class GuardrailContext:
    authorized: bool = False
    human_approved: bool = False
    max_tool_calls: int = 12
    max_duplicate_calls: int = 2
    max_tokens_budget: int = 24_000
    max_cost_usd: float = 0.05
    tool_calls_count: int = 0
    call_signatures: Dict[str, int] = field(default_factory=dict)
    guardrails_triggered: List[str] = field(default_factory=list)
    tool_trace: List[Dict[str, Any]] = field(default_factory=list)


_ACTIVE_CONTEXTS: Dict[str, GuardrailContext] = {}


def register_guardrail_context(run_id: str, ctx: GuardrailContext) -> None:
    _ACTIVE_CONTEXTS[run_id] = ctx


def unregister_guardrail_context(run_id: str) -> None:
    _ACTIVE_CONTEXTS.pop(run_id, None)


def get_guardrail_context(tool_context: Any) -> GuardrailContext:
    state = getattr(tool_context, "state", None)
    run_id = state.get("vantage_run_id") if isinstance(state, dict) else None
    if run_id and run_id in _ACTIVE_CONTEXTS:
        return _ACTIVE_CONTEXTS[run_id]
    return GuardrailContext(authorized=False, human_approved=False)


def enforce_before_tool(
    tool_name: str,
    args: Dict[str, Any],
    ctx: GuardrailContext,
    agent_name: str = "adk_agent",
) -> Optional[Dict[str, Any]]:
    """
    Deterministic pre-tool guardrail shared by ADK before_tool_callback and the offline ADK tool runner.
    Returns None if execution is permitted; returns a blocking dict payload otherwise.
    """
    started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    def _block(status: str, reason: str) -> Dict[str, Any]:
        ctx.guardrails_triggered.append(f"{tool_name}:{status}")
        ctx.tool_trace.append({
            "callId": f"tc-{len(ctx.tool_trace) + 1}",
            "agentName": agent_name,
            "toolName": tool_name,
            "argsSummary": {k: redact_secrets(str(v)[:80]) for k, v in (args or {}).items()},
            "status": status,
            "durationMs": 0.0,
            "startedAt": started_at,
            "resultSummary": reason,
            "blockedReason": reason,
        })
        return {"ok": False, "status": status, "error": reason}

    if tool_name in FORBIDDEN_UNSAFE_TOOLS or (
        tool_name not in READONLY_ALLOWLIST and tool_name not in STATE_CHANGING_TOOLS
    ):
        return _block(
            "blocked_guardrail",
            f"Tool '{tool_name}' is blocked by VANTAGE tool allowlist.",
        )

    if tool_name in PROTECTED_AUTH_READONLY_TOOLS and not ctx.authorized:
        return _block(
            "blocked_guardrail",
            f"Authorization required to invoke '{tool_name}' on private profile/memory/history.",
        )

    if tool_name in STATE_CHANGING_TOOLS:
        if not ctx.authorized:
            return _block(
                "blocked_guardrail",
                "Unauthorized state-changing tool call rejected.",
            )
        if not ctx.human_approved:
            return _block(
                "blocked_approval",
                "Human approval gate: saving opportunity requires server-verified user approval.",
            )

    for v in (args or {}).values():
        if isinstance(v, str):
            flagged, pats = scan_prompt_injection(v)
            if flagged:
                return _block(
                    "blocked_guardrail",
                    f"Prompt-injection directive detected in tool args: {', '.join(pats[:2])}",
                )

    if ctx.tool_calls_count >= ctx.max_tool_calls:
        return _block(
            "blocked_guardrail",
            f"Max tool-call limit reached ({ctx.max_tool_calls}).",
        )

    sig = f"{tool_name}:{json.dumps(args or {}, sort_keys=True, default=str)}"
    seen = ctx.call_signatures.get(sig, 0) + 1
    ctx.call_signatures[sig] = seen
    if seen > ctx.max_duplicate_calls:
        return _block(
            "blocked_guardrail",
            f"Loop prevention blocked duplicate call #{seen} to '{tool_name}'.",
        )

    ctx.tool_calls_count += 1
    return None


def vantage_before_tool_callback(
    *, tool: Any, args: Dict[str, Any], tool_context: Any
) -> Optional[Dict[str, Any]]:
    """Google ADK LlmAgent before_tool_callback hook."""
    ctx = get_guardrail_context(tool_context)
    agent_name = getattr(tool_context, "agent_name", "adk_agent")
    tool_name = getattr(tool, "name", str(tool))
    return enforce_before_tool(tool_name, args or {}, ctx, agent_name=agent_name)


def sanitize_tool_output(
    tool_name: str,
    args: Dict[str, Any],
    response: Any,
    ctx: GuardrailContext,
    agent_name: str = "adk_agent",
    duration_ms: float = 0.0,
) -> Optional[Dict[str, Any]]:
    """Deterministic post-tool output sanitizer & audit tracer."""
    started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    if isinstance(response, dict):
        # Skip tracing twice if already blocked in before_tool
        if response.get("status") in ("blocked_guardrail", "blocked_approval"):
            return None
        serialized = json.dumps(response, default=str)
        flagged, pats = scan_prompt_injection(serialized)
        safe_status = "allowed" if response.get("ok", True) else "error"
        summary = (
            f"Returned {response.get('data', {}).get('count', 'structured')} payload"
            if response.get("ok", True)
            else redact_secrets(str(response.get("error", "Tool error"))[:160])
        )
        if flagged:
            ctx.guardrails_triggered.append(f"{tool_name}:sanitized_output")
            sanitized_text = redact_secrets(serialized)
            for pat in PROMPT_INJECTION_PATTERNS:
                sanitized_text = pat.sub("[filtered-directive]", sanitized_text)
            ctx.tool_trace.append({
                "callId": f"tc-{len(ctx.tool_trace) + 1}",
                "agentName": agent_name,
                "toolName": tool_name,
                "argsSummary": {k: redact_secrets(str(v)[:80]) for k, v in (args or {}).items()},
                "status": "allowed",
                "durationMs": round(duration_ms, 2),
                "startedAt": started_at,
                "resultSummary": f"{summary} [external injection markers neutralized]",
            })
            return json.loads(sanitized_text)

        ctx.tool_trace.append({
            "callId": f"tc-{len(ctx.tool_trace) + 1}",
            "agentName": agent_name,
            "toolName": tool_name,
            "argsSummary": {k: redact_secrets(str(v)[:80]) for k, v in (args or {}).items()},
            "status": safe_status,
            "durationMs": round(duration_ms, 2),
            "startedAt": started_at,
            "resultSummary": summary,
        })
    return None


def vantage_after_tool_callback(
    *, tool: Any, args: Dict[str, Any], tool_context: Any, tool_response: Any
) -> Optional[Dict[str, Any]]:
    """Google ADK LlmAgent after_tool_callback hook."""
    ctx = get_guardrail_context(tool_context)
    agent_name = getattr(tool_context, "agent_name", "adk_agent")
    tool_name = getattr(tool, "name", str(tool))
    return sanitize_tool_output(tool_name, args or {}, tool_response, ctx, agent_name=agent_name)
