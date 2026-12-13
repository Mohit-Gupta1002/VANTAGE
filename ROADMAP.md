# VANTAGE 2.0 — Development Roadmap (Phases 1–5)

Phase 1 delivered live public ingestion, SQLite/JSON persistence, SSRF/sanitization guardrails, deterministic BM25 retrieval, explainable ranking, and automated evaluation. Phase 2 added persistent chunking, cached embeddings, Hybrid RRF (`hybrid_rrf`), separated claim-support verification, and the 125-record benchmark. Phase 3 delivered Google ADK orchestration, bounded agents, MCP tools, security callbacks, and the Agent Execution Observatory.

**Phase 4 is now implemented and verified** on `feature/vantage-2-live-intelligence`, establishing cloud-ready persistence, memory, and Graph RAG infrastructure. **Phase 5** remains upcoming and is not yet implemented.

---

## Phase 4 — Persistent Intelligence, Agent Memory & Graph RAG (Implemented & Verified)
- **PostgreSQL + pgvector (`src/lib/storage/postgresStore.ts`, `migrations.ts`, `pgvector.ts`)**: Versioned schema migrations (`001`–`004`), parameterized connection pooling, space-isolated `vector(256)` hash and `vector(768)` neural HNSW search, and non-destructive SQLite->Postgres migration CLI (`npm run db:migrate:pg`).
- **Redis Cache & Budget Layer (`src/lib/cache/redisCache.ts`)**: `VantageCacheService` (`ioredis` + `MemoryCacheFallback`) for query/freshness caching, post-ingestion invalidation, distributed rate limits, and atomic spend counters (`RedisVL` omitted cleanly to avoid duplicating `pgvector`).
- **3-Tier Persistent Agent Memory (`src/lib/memory/agentMemoryStore.ts`)**: User/workspace-isolated `working`, `episodic`, and `semantic` memory tiers with explicit consent controls, inferred-vs-confirmed boundaries, and CRUD `/api/memory` + `/api/history` APIs.
- **Knowledge Graph & Graph RAG (`src/lib/graph/`)**: Canonical entity-relationship graph (`537` entities / `1,089` benchmark edges), alias resolution, `verified_evidence` vs `inferred_hypothesis` tracking, bounded multi-hop SQL traversal, `graph_rag` mode (`nDCG@5 = 0.9483` over `hybrid_rrf` `0.9441`), and 6 new KG/memory MCP + ADK tools.
- **Workstation UI & Docker Hardening**: Interactive `KnowledgeGraphView`, `Agent Memory & Consent` controls, Graph RAG Observatory toggle, and `pgvector` + `redis` + `vantage-egress` ADK Docker Compose topology.
- *Pending External Verifications*: Live Gemini `768`-d embeddings & online ADK LLM execution await a server-side `GEMINI_API_KEY`; local Docker Compose build awaits Docker Engine on the workstation (CI verifies real `pgvector` + `redis` service containers).

## Phase 5 — Production Intelligence (Planned Next)
- **Scheduled Background Ingestion**: Cron/queue-backed autonomous sync workers with real-time staleness & deadline countdown alerts.
- **Hybrid Edge-Cloud Model Routing (`HybridModelRouter`)**: Route lightweight classification/extraction to local edge models (e.g., Gemini Nano) and complex multi-hop synthesis to cloud Gemini models when keys are configured.
- **Full Observability & Cloud Deployment**: OpenTelemetry spans, WAF/CSP header enforcement, automated WCAG 2.1 AA audit, and live multi-container cloud deployment with managed PostgreSQL (`pgvector`), Redis, and ADK workers.
