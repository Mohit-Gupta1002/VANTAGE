# VANTAGE 2.0 — Development Roadmap (Phases 2–5)

Phase 1 established live ingestion, SQLite/JSON persistence, SSRF/sanitization guardrails, deterministic BM25 retrieval, explainable ranking, and the benchmark harness. Phase 2 delivered persistent chunking, cached embeddings, hybrid RRF + deterministic reranking, grounded claim synthesis with deterministic fallback, research execution traces, single-user auth boundaries, Playwright browser verification, and a 113-record 4-way benchmark.

Phases 3–5 below document upcoming capabilities and their prepared extension contracts (`src/lib/architecture/extensions.ts`).

---

## Phase 2 — Advanced Retrieval (Completed in v0.2)
- **Chunk Indexing & Embedding Cache**: Metadata-aware section chunking (`src/lib/rag/chunker.ts`) and SHA-256 cached vector persistence in SQLite `document_chunks` / `embedding_cache`.
- **Hybrid Search & Reranking**: Dual BM25 + dense vector similarity search combined via Reciprocal Rank Fusion (`k = 60`) and multi-signal reranking (`bm25`, `semantic`, `hybrid_rrf`, `hybrid_reranked`).
- **Grounded Synthesis & Trace UI**: Optional Gemini (`gemini-2.5-flash` / `text-embedding-004`) with deterministic extractive/local-semantic fallback disclosure, chunk-verified claims, Research Evidence Panel, and latency/cost telemetry.
- **Expanded Evaluation**: Scaled benchmark corpus to $n = 113$ manually audited records and 20 held-out queries comparing all 4 retrieval modes (`Recall@K`, `Precision@K`, `MRR`, `nDCG@5`, citation format/correctness/support, abstention, latency, cost).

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
