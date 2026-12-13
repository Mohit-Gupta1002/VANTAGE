# VANTAGE 2.0 — Development Roadmap (Phases 1–5 Complete)

All five planned engineering phases of **VANTAGE 2.0** are now implemented and verified on `feature/vantage-2-live-intelligence`:

| Phase | Scope | Status |
|---|---|---|
| **Phase 1 — Live Intelligence Infrastructure** | 8 verified public adapters, SSRF-safe `safeFetch()`, normalization/dedup, SQLite WAL + JSON fallback, BM25, explainable fit scoring, initial evals | **Complete & Verified** |
| **Phase 2 — Advanced Retrieval & Grounded RAG** | Metadata chunking, `CachedEmbeddingService`, Hybrid RRF (`hybrid_rrf`), claim-evidence verifier, Evidence Panel UI, 125-record benchmark | **Complete & Verified** |
| **Phase 3 — Google ADK & MCP Integration** | Python `google-adk` FastAPI orchestrator, 4 specialized + single agent, MCP stdio/HTTP server, callbacks, Model Armor hook, Observatory UI | **Complete & Verified (offline fallback; live Gemini awaiting key)** |
| **Phase 4 — Persistent Memory & Graph RAG** | `PostgresIntelligenceStore` (`pgvector` space-isolated HNSW), Redis cache, 3-tier `AgentMemoryStore`, Knowledge Graph & `Graph RAG`, UI Explorer | **Complete & Verified (live Postgres+Redis in CI)** |
| **Phase 5 — Production Intelligence & Release Readiness** | Audit remediations (server identity, Lua atomic budget, `queryKgSubgraph`, 11-table checksum migration), autonomous worker & proactive briefings, `HybridIntelligenceRouter`, OpenTelemetry `/api/health` & `/api/metrics`, CSP headers, WCAG 2.2 AA polish, Docker Compose CI job | **Complete & Verified** |

---

## Pending Owner Approvals & External Environment Gates

1. **Live Gemini Inference (`GEMINI_API_KEY`)**: **Verified locally** (`gemini-embedding-001` `768`-d MRL, `gemini-3.5-flash-lite` Hybrid & Graph RAG, live Python Google ADK single/multi-agent `Runner`); public CI runners continue running deterministic offline suites without cloud API secrets.
2. **OSS License Adoption**: Repository owner review & approval to add an open-source `LICENSE` (recommended: MIT).
3. **Production Merge & Release Tag**: Repository owner approval before merging draft PR #1 (`feature/vantage-2-live-intelligence` -> `main`).
