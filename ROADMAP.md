# VANTAGE 2.0 — Development Roadmap (Phases 3–5)

Phase 1 established live ingestion, SQLite/JSON persistence, SSRF/sanitization guardrails, deterministic BM25 retrieval, explainable ranking, and the benchmark harness. Phase 2 delivered persistent chunking, cached embeddings, Hybrid RRF (`hybrid_rrf` justified default), separated citation-reference vs. claim-support verification, and a 125-record benchmark. Phase 3 delivered Google ADK orchestration, bounded specialized agents, Model Context Protocol tools, Agent Execution Observatory UI, and 3-way evaluation.

Phases 4–5 below document upcoming capabilities (NOT yet implemented) and their prepared extension contracts (`src/lib/architecture/extensions.ts`).

---

## Phase 3 — Agentic Intelligence, Google ADK & MCP (Architecture Complete; Live Gemini Pending Key)
- **Google ADK Service (`adk_service/`)**: FastAPI microservice integrating `google-adk` (`LlmAgent`, `SequentialAgent`, `App`, `Runner`, `InMemorySessionService`, `RunConfig(max_llm_calls=10)`).
- **Specialized Agents + Single-Agent Baseline**: `opportunity_discovery_agent`, `research_intelligence_agent`, `evidence_critic_agent`, `personal_fit_agent`, `vantage_orchestrator`, and `vantage_single_agent`.
- **MCP Integration**: `@modelcontextprotocol/sdk` + Zod (`scripts/mcp-server.mjs`, `/api/internal/mcp`) exposing 7 read-only tools plus approval-gated `propose_save_opportunity`.
- **Security & Observatory UI**: `before_tool_callback` / `after_tool_callback`, `ModelArmorInspector`, loop & tool-call limits, AI budget caps, and real-time Agent Execution Observatory in `ResearchModal.tsx`.
- *Credential Gate*: Real cloud Gemini ADK turns await configuring a server `GEMINI_API_KEY`; offline deterministic MCP orchestration and mocked ADK `pytest` suites pass cleanly.

## Phase 4 — Persistent & Graph Intelligence
- **PostgreSQL + pgvector / Supabase**: Implement `PostgresIntelligenceStore` behind `IntelligenceStore` for multi-instance cloud persistence.
- **Redis & RedisVL**: Add `ContextCacheAdapter` for hot query/briefing caching and low-latency vector search.
- **Agent Memory**: Persist user preferences, dismissed opportunities, and validated hypotheses via `AgentMemoryStore`.
- **Graph RAG**: Build an entity-relationship knowledge graph linking organizations, domains, skills, regulations, and opportunities (`GraphRagProvider`) for multi-hop cross-domain discovery.

## Phase 5 — Production Intelligence
- **Scheduled Background Ingestion**: Automated cron/worker sync with staleness alerts and deadline countdown notifications.
- **Hybrid Edge-Cloud Model Routing**: Route lightweight classification/extraction tasks to local edge models (e.g., Gemini Nano via `HybridModelRouter`) and complex synthesis to cloud Gemini models.
- **Security Hardening & Observability**: OpenTelemetry tracing, automated dependency scanning, and WAF/CSP enforcement.
- **Accessibility & Cloud Deployment**: WCAG 2.1 AA audit and containerized deployment with managed Postgres & Redis.
