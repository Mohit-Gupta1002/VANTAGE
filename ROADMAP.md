# VANTAGE 2.0 — Development Roadmap (Phases 2–5)

Phase 1 established the live ingestion engine, SQLite/JSON persistence, SSRF/sanitization guardrails, deterministic BM25 retrieval baseline, explainable personal-fit ranking, and benchmark evaluation harness.

Phases 2–5 below document planned future capabilities and their prepared Phase 1 extension contracts (`src/lib/architecture/extensions.ts`, `src/lib/research/retrieverInterface.ts`).

---

## Phase 2 — Advanced Retrieval
- **Hybrid Search**: Combine Phase 1 Okapi BM25 (`src/lib/research/bm25.ts`) with dense vector embeddings (`EmbeddingProvider` + `VectorIndexAdapter`) via Reciprocal Rank Fusion (RRF).
- **Cross-Encoder Reranking**: Implement `RerankerProvider` to re-score top-25 hybrid candidates for query-opportunity alignment.
- **Grounded RAG Synthesis**: Synthesize multi-source briefs strictly constrained to retrieved `evidenceExcerpts` with sentence-level citation checks.
- **Expanded Evaluation**: Scale benchmark corpus to $n \ge 100$ manually audited opportunities and add NDCG@10, faithfulness, and citation precision metrics.

## Phase 3 — Agentic Intelligence
- **Google ADK Integration**: Implement specialized research, eligibility-verification, and intersection-discovery agents (`AdkAgentSpec`).
- **MCP Tools**: Expose VANTAGE retrieval, source health, and action-tracker mutations as scoped Model Context Protocol servers (`McpToolDescriptor`).
- **Execution Traces & Human Approval**: Persist step-by-step agent tool call traces with deterministic guardrails (`ModelArmorAdapter`) and mandatory human approval before external writes or tracker mutations.
- **Sandboxed Code/Analysis Execution**: Execute untrusted parsing or validation scripts inside ephemeral Docker containers (`SandboxExecutionRequest`) with `networkDisabled: true`.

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
