"""ADK Python tool bridge delegating to VANTAGE's TypeScript MCP/service API."""

from __future__ import annotations

import os
from typing import Any, Callable, Dict, Optional

import httpx


class VantageMcpBridge:
    """Typed client invoking VANTAGE's authenticated /api/internal/mcp endpoint."""

    def __init__(
        self,
        base_url: Optional[str] = None,
        service_token: Optional[str] = None,
        transport_override: Optional[Callable[[str, Dict[str, Any]], Dict[str, Any]]] = None,
    ) -> None:
        self.base_url = (base_url or os.getenv("VANTAGE_APP_URL", "http://127.0.0.1:3000")).rstrip("/")
        self.service_token = (
            service_token
            or os.getenv("VANTAGE_ADMIN_TOKEN", "")
            or os.getenv("VANTAGE_INGEST_TOKEN", "")
        ).strip()
        self.transport_override = transport_override

    def call_tool(
        self,
        tool_name: str,
        args: Dict[str, Any],
        human_approved: bool = False,
    ) -> Dict[str, Any]:
        if self.transport_override is not None:
            return self.transport_override(tool_name, {**args, "humanApproved": human_approved})

        headers = {"Content-Type": "application/json"}
        if self.service_token:
            headers["x-vantage-token"] = self.service_token

        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(
                    f"{self.base_url}/api/internal/mcp",
                    headers=headers,
                    json={
                        "toolName": tool_name,
                        "args": args,
                        "humanApproved": human_approved,
                    },
                )
                return resp.json()
        except Exception as exc:
            return {
                "ok": False,
                "toolName": tool_name,
                "status": "tool_unavailable",
                "error": f"MCP bridge request failed: {exc}",
            }


def build_adk_tools(bridge: VantageMcpBridge, human_approved: bool = False) -> Dict[str, Callable[..., Dict[str, Any]]]:
    """Builds Python FunctionTool callables with docstrings & strict arg annotations for Google ADK."""

    def search_opportunities(
        query: str,
        domain: str = "All",
        geography: str = "",
        limit: int = 6,
    ) -> Dict[str, Any]:
        """Search persisted opportunities via BM25 lexical matching and domain/geography filters."""
        args: Dict[str, Any] = {"query": query, "limit": limit}
        if domain and domain != "All":
            args["domain"] = domain
        if geography:
            args["geography"] = geography
        return bridge.call_tool("search_opportunities", args)

    def get_opportunity_details(opportunityId: str) -> Dict[str, Any]:
        """Get detailed metadata, deadline, eligibility, and evidence excerpts for an opportunity."""
        return bridge.call_tool("get_opportunity_details", {"opportunityId": opportunityId})

    def search_intelligence_signals(
        query: str,
        domain: str = "All",
        geography: str = "",
        limit: int = 5,
    ) -> Dict[str, Any]:
        """Search real-world research, policy, and market intelligence signals."""
        args: Dict[str, Any] = {"query": query, "limit": limit}
        if domain and domain != "All":
            args["domain"] = domain
        if geography:
            args["geography"] = geography
        return bridge.call_tool("search_intelligence_signals", args)

    def retrieve_evidence(
        query: str,
        domain: str = "All",
        geography: str = "",
        retrievalMode: str = "hybrid_rrf",
        limit: int = 6,
    ) -> Dict[str, Any]:
        """Retrieve hybrid RRF/BM25/vector evidence chunks, claims, and source citations."""
        args: Dict[str, Any] = {
            "query": query,
            "retrievalMode": retrievalMode,
            "limit": limit,
        }
        if domain and domain != "All":
            args["domain"] = domain
        if geography:
            args["geography"] = geography
        return bridge.call_tool("retrieve_evidence", args)

    def get_source_health(onlyEnabled: bool = True) -> Dict[str, Any]:
        """Inspect VANTAGE source adapter health, latency, and sync telemetry."""
        return bridge.call_tool("get_source_health", {"onlyEnabled": onlyEnabled})

    def evaluate_opportunity_fit(opportunityId: str) -> Dict[str, Any]:
        """Evaluate opportunity relevance and unknown eligibility against the authorized user profile."""
        return bridge.call_tool("evaluate_opportunity_fit", {"opportunityId": opportunityId})

    def retrieve_historical_context(query: str, domain: str = "All", limit: int = 2) -> Dict[str, Any]:
        """Retrieve curated 10-year historical precedent patterns matching a domain or topic."""
        args: Dict[str, Any] = {"query": query, "limit": limit}
        if domain and domain != "All":
            args["domain"] = domain
        return bridge.call_tool("retrieve_historical_context", args)

    def propose_save_opportunity(
        opportunityId: str,
        notes: str = "",
        nextAction: str = "",
    ) -> Dict[str, Any]:
        """State-changing tool to save an opportunity to the tracker; blocked unless human_approved=True."""
        return bridge.call_tool(
            "propose_save_opportunity",
            {
                "opportunityId": opportunityId,
                "notes": notes,
                "nextAction": nextAction,
                "humanApproved": human_approved,
            },
            human_approved=human_approved,
        )

    def search_knowledge_graph(
        query: str,
        entityType: str = "",
        limit: int = 12,
    ) -> Dict[str, Any]:
        """Search Knowledge Graph entities (organizations, technologies, regulations, geographies, programmes)."""
        args: Dict[str, Any] = {"query": query, "limit": limit}
        if entityType:
            args["entityType"] = entityType
        return bridge.call_tool("search_knowledge_graph", args)

    def get_entity_relationships(
        entityId: str,
        maxHops: int = 2,
        limit: int = 12,
    ) -> Dict[str, Any]:
        """Traverse verified direct edges and bounded multi-hop graph paths for a normalized entity ID."""
        return bridge.call_tool(
            "get_entity_relationships",
            {"entityId": entityId, "maxHops": maxHops, "limit": limit},
        )

    def retrieve_connected_evidence(
        query: str,
        maxHops: int = 2,
    ) -> Dict[str, Any]:
        """Retrieve multi-hop Graph RAG paths connecting query entities, regulations, and opportunities."""
        return bridge.call_tool("retrieve_connected_evidence", {"query": query, "maxHops": maxHops})

    def retrieve_agent_memory(
        tier: str = "semantic",
        onlyConfirmed: bool = True,
        limit: int = 15,
    ) -> Dict[str, Any]:
        """Read authorized, user-isolated agent memories (requires user confirmation for preferences)."""
        return bridge.call_tool(
            "retrieve_agent_memory",
            {"tier": tier, "onlyConfirmed": onlyConfirmed, "limit": limit},
        )

    def get_previous_research(limit: int = 10) -> Dict[str, Any]:
        """Retrieve previous research sessions and outcomes for continuity (requires authorization)."""
        return bridge.call_tool("get_previous_research", {"limit": limit})

    def find_cross_domain_opportunities(query: str, limit: int = 5) -> Dict[str, Any]:
        """Find cross-domain opportunity hypotheses connecting regulations, technologies, and startups."""
        return bridge.call_tool("find_cross_domain_opportunities", {"query": query, "limit": limit})

    return {
        "search_opportunities": search_opportunities,
        "get_opportunity_details": get_opportunity_details,
        "search_intelligence_signals": search_intelligence_signals,
        "retrieve_evidence": retrieve_evidence,
        "get_source_health": get_source_health,
        "evaluate_opportunity_fit": evaluate_opportunity_fit,
        "retrieve_historical_context": retrieve_historical_context,
        "search_knowledge_graph": search_knowledge_graph,
        "get_entity_relationships": get_entity_relationships,
        "retrieve_connected_evidence": retrieve_connected_evidence,
        "retrieve_agent_memory": retrieve_agent_memory,
        "get_previous_research": get_previous_research,
        "find_cross_domain_opportunities": find_cross_domain_opportunities,
        "propose_save_opportunity": propose_save_opportunity,
    }
