# VANTAGE 2.0 — System Architecture

## 1. Before vs. After Architecture

### Previous Architecture (v0.1 MVP)
- **Client-coupled static data**: `src/app/page.tsx` imported `RAW_SIGNALS` and `SEED_OPPORTUNITIES` directly in client bundles.
- **Ephemeral memory**: `SAVED_OPPORTUNITIES_STORE` was an in-memory JS array reset on every server restart.
- **Unbounded fallback research**: `executeResearchQuery()` performed naive `.includes()` matching and silently fell back to returning the first 3 seed signals even when zero signals matched the query.
- **No external ingestion**: No adapters, no URL canonicalization, no deduplication, no deadline expiration tracking, and no SSRF/sanitization guardrails.

### New Architecture (v0.3 Phases 1, 2 & 3 Agentic + MCP)
```
Public Sources (8 Allowlisted HTTPS APIs / Feeds)
   │
   ▼  safeFetch() [HTTPS, Host Allowlist, DNS Private-IP Check, Timeout, Rate Limit]
Source Adapters (src/lib/ingestion/adapters/*)
   │
   ▼  sanitizeExternalText() + normalizeOpportunity() + deduplicateOpportunities()
Persistence Layer (IntelligenceStore -> SQLite WAL / Atomic JSON Fallback)
   │   ├── opportunities, signals, source_health, ingestion_runs, profile, user_opportunities
   │   └── document_chunks & embedding_cache (Phase 2 persistent vector & chunk tables)
   │
   ├──► Post-Ingestion Metadata-Aware Chunking & Cached Embeddings (src/lib/rag/)
   ├──► Phase 2 Hybrid RAG Pipeline (default: hybrid_rrf; also bm25, semantic, hybrid_reranked)
   │      └── Grounded Claim Verifier (citationReferenceValid != supportedByEvidence)
   ├──► Model Context Protocol Layer (src/lib/mcp/tools.ts + scripts/mcp-server.mjs + /api/internal/mcp)
   │      └── 7 Read-Only Zod Tools + Approval-Gated propose_save_opportunity
   ├──► Google ADK Orchestrator (adk_service/ + /api/agents/research + src/lib/agents/orchestrator.ts)
   │      ├── Single-Agent Baseline (vantage_single_agent)
   │      ├── Sequential Multi-Agent Pipeline (Discovery -> Research -> Critic -> Personal-Fit)
   │      └── ADK before_tool_callback / after_tool_callback + ModelArmorInspector + Spend Caps
   └──► Workstation UI (Evidence Panel + Agent Execution Observatory + Approval Gate)
```

---

## 2. Data Ingestion Pipeline (`src/lib/ingestion/`)

1. **Source Registry (`registry.ts`)**: Declares approved public sources, allowed hostnames, rate limits per minute, timeouts, and quality tiers (`primary_official`, `verified_aggregator`, `community_signal`).
2. **Adapters (`adapters/*.ts`)**: Fetch raw payloads via `safeFetch()`, strip HTML/scripts/prompt-injection directives via `sanitizeExternalText()`, validate URLs via `sanitizeExternalUrl()`, and map strictly observed fields. Unknown deadlines stay `null`; unknown eligibility stays `[]`.
3. **Normalization & Validation (`normalize.ts`)**:
   - Canonicalizes URLs (removes UTM tracking params, hashes, trailing slashes).
   - Generates deterministic IDs (`opp-live-<sha256_12>`) from canonical keys (`sourceId:canonicalUrl|normalizedTitle|normalizedOrg`).
   - Computes content fingerprints (`sha256_16`) to detect unchanged re-ingested records.
   - Scores opportunities deterministically from verifiable source indicators.
4. **Deduplication & Expiration (`pipeline.ts` + `sqliteStore.ts`)**:
   - Deduplicates both within a batch (`deduplicateOpportunities`) and across runs in SQLite via `canonical_key`, `original_source_url`, and `content_fingerprint`.
   - Marks records with past `deadline < now` as `isExpired: true` and `freshnessStatus: "expired"`.
   - Isolates per-source failures so previously cached records remain intact when an upstream API experiences downtime.

---

## 3. Persistence Abstraction (`src/lib/storage/`)

`IntelligenceStore` (`src/lib/storage/types.ts`) decouples all application logic from the physical database:
- **Primary**: `SqliteIntelligenceStore` (`src/lib/storage/sqliteStore.ts`) using Node 24 built-in `node:sqlite` (`DatabaseSync` with `PRAGMA journal_mode = WAL`, transactional upserts, and indexed lookup columns).
- **Fallback**: `JsonFileIntelligenceStore` (`src/lib/storage/jsonStore.ts`) using serialized write locking and temp-file + atomic `fs.rename()`.
- **Cloud Migration Path (Phase 4)**: Implement `PostgresIntelligenceStore` satisfying `IntelligenceStore` without modifying adapters, normalization, research, or API handlers.

### Local File-Based Persistence Limitations
- Designed for single-node local workstations, containers with persistent volumes, or traditional VMs.
- Ephemeral serverless environments (e.g., AWS Lambda / Vercel serverless functions) reset local disk state across cold starts and should not rely on `./data/vantage.db` in production without migrating to PostgreSQL/Supabase.
- Single-writer SQLite WAL handles moderate concurrent reads cleanly, though high-write multi-instance scaling requires PostgreSQL + Redis in Phase 4.

---

## 4. Phase 2 Retrieval & Grounded Synthesis (`src/lib/rag/` + `src/lib/research/index.ts`)

1. **Metadata-Aware Chunker (`src/lib/rag/chunker.ts`)**: Splits persisted opportunities and signals into section-tagged chunks (`overview`, `evidence`, `eligibility`, `action`) carrying structured metadata headers and SHA-256 `contentHash` digests for incremental re-indexing.
2. **Embedding Provider Abstraction & Cache (`src/lib/rag/embeddings.ts`)**:
   - Primary: `GeminiEmbeddingProvider` (`text-embedding-004` when `GEMINI_API_KEY` is configured server-side).
   - Fallback: `LocalSemanticHashEmbeddingProvider` (deterministic 256-dim unigram + domain concept anchor + character trigram hashing, zero API cost).
   - `CachedEmbeddingService` caches vectors per `(model_id, text_hash)` in SQLite `embedding_cache` (or JSON `embeddingCache`).
3. **Hybrid Retrieval, Fusion & Reranking (`src/lib/rag/vectorIndex.ts`, `reranker.ts`)**:
   - `POST /api/research` supports four explicit retrieval modes: `bm25`, `semantic`, `hybrid_rrf`, and `hybrid_reranked` (default).
   - `fuseWithRRF()` combines lexical BM25 and dense cosine chunk hits via Reciprocal Rank Fusion ($k = 60$).
   - `rerankCandidates()` applies deterministic title/metadata query coverage, dual-retriever consensus bonuses, freshness penalties/bonuses, and tail noise filtering.
4. **Evidence-Grounded Synthesis & Citation Verifier (`src/lib/rag/synthesizer.ts`)**:
   - Optional `gemini-2.5-flash` grounded claim generation constrained strictly to retrieved `CHUNK_ID` excerpts, falling back transparently to deterministic extractive claims when `GEMINI_API_KEY` is unset or unavailable.
   - `verifyClaimsAgainstChunks()` strips any claim or cited chunk ID not present in the retrieved candidate set.
   - When total matched evidence is zero, synthesis enters `abstained` mode (`evidenceStatus: "insufficient"`, `0` claims).

---

## 5. Phase 3 Google ADK & Model Context Protocol (`adk_service/` + `src/lib/mcp/` + `src/lib/agents/`)

1. **MCP Integration (`src/lib/mcp/tools.ts`, `scripts/mcp-server.mjs`, `/api/internal/mcp`)**:
   - Registers 7 strictly read-only Zod-validated tools wrapping existing VANTAGE TypeScript services (no duplicate logic, no SQL/shell/filesystem/unrestricted fetch tools): `search_opportunities`, `get_opportunity_details`, `search_intelligence_signals`, `retrieve_evidence`, `get_source_health`, `evaluate_opportunity_fit` (authorized only), `retrieve_historical_context`.
   - Separates `propose_save_opportunity` as an explicitly gated mutating action requiring both workstation authorization and `humanApproved: true`.
2. **Python Google ADK Orchestrator (`adk_service/`)**:
   - FastAPI microservice (`/health`, `/agents`, `/run`) implementing `google-adk` `LlmAgent`, `SequentialAgent`, `App`, `Runner`, `InMemorySessionService`, and `RunConfig(max_llm_calls=10)`.
   - Compares `vantage_single_agent` against `vantage_orchestrator` coordinating 4 bounded sub-agents: `opportunity_discovery_agent`, `research_intelligence_agent`, `evidence_critic_agent`, and `personal_fit_agent`.
   - Enforces `vantage_before_tool_callback` and `vantage_after_tool_callback` guardrails plus `ModelArmorInspector`.
   - When `GEMINI_API_KEY` is unset or `ADK_SERVICE_URL` is offline, routes cleanly through deterministic MCP orchestration with explicit `offline_adk_tools_fallback` disclosure.

---

## 6. Technology Choices

| Layer | Choice | Rationale |
|---|---|---|
| Runtime | Node.js 24 (`node:sqlite`, `--experimental-strip-types`) + Python 3.11 (`google-adk`) | Fast local SQLite WAL, zero C++ native build deps, official `google-adk` FastAPI orchestration |
| Retrieval & RAG | Okapi BM25 + SQLite `document_chunks` / `embedding_cache` + RRF (`hybrid_rrf` default) | Highest Recall@5 (`0.9318`) & nDCG@5 (`0.9361`) over BM25 baseline with $0.00 offline fallback |
| MCP Layer | `@modelcontextprotocol/sdk` + Zod schemas | Standardized stdio & authenticated HTTP tool interfaces over VANTAGE's deterministic core |
| Security | `safeFetch`, HMAC Auth/Token, `budget.ts` caps, ADK callbacks, `ModelArmorInspector` | Prevents SSRF, unauthorized profile/save access, unbounded cloud spend, loops, and injection |

---

## 7. Extension Points for Phases 4–5 (`src/lib/architecture/extensions.ts`)

Clean TypeScript interfaces are already defined for future integration:
- **Retrieval**: `IntelligenceRetriever`, `EmbeddingProvider`, `VectorIndexAdapter` (RedisVL / pgvector), `RerankerProvider`.
- **Agentic & Tooling**: `AdkAgentSpec` (Google ADK), `McpToolDescriptor`, `SandboxExecutionRequest` (Docker).
- **Reliability & Memory**: `ModelArmorAdapter`, `ContextCacheAdapter` (Redis), `AgentMemoryStore`, `GraphRagProvider`, `HybridModelRouter` (Gemini Nano + Cloud).
