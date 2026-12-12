# VANTAGE 2.0 — System Architecture

## 1. Before vs. After Architecture

### Previous Architecture (v0.1 MVP)
- **Client-coupled static data**: `src/app/page.tsx` imported `RAW_SIGNALS` and `SEED_OPPORTUNITIES` directly in client bundles.
- **Ephemeral memory**: `SAVED_OPPORTUNITIES_STORE` was an in-memory JS array reset on every server restart.
- **Unbounded fallback research**: `executeResearchQuery()` performed naive `.includes()` matching and silently fell back to returning the first 3 seed signals even when zero signals matched the query.
- **No external ingestion**: No adapters, no URL canonicalization, no deduplication, no deadline expiration tracking, and no SSRF/sanitization guardrails.

### New Architecture (v0.2 Phase 1 & Phase 2 Hybrid RAG)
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
   ├──► Post-Ingestion Metadata-Aware Chunking & Cached Embeddings (src/lib/rag/chunker.ts + embeddings.ts)
   ├──► Phase 2 Hybrid RAG Pipeline (src/lib/research/index.ts + src/lib/rag/*)
   │      ├── Lexical BM25 (Okapi BM25 field-weighted baseline)
   │      ├── Dense Vector Search (searchVectorChunks: Gemini text-embedding-004 or LocalSemanticHash)
   │      ├── Reciprocal Rank Fusion (fuseWithRRF, k=60)
   │      ├── Deterministic Multi-Signal Reranker (rerankCandidates)
   │      └── Grounded Claim Synthesizer (synthesizeGroundedClaims + verifyClaimsAgainstChunks)
   ├──► Deterministic Quality + Personal Fit Ranker (src/lib/scoring.ts)
   └──► App Router REST APIs (/api/auth/session, /api/dashboard, /api/opportunities/*, /api/research, /api/ingestion/*)
           │
           ▼
        Workstation UI (LIVE/CACHED/EXPIRED/DEMO badges + Research Evidence Panel + Execution Trace)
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

## 5. Technology Choices

| Layer | Choice | Rationale |
|---|---|---|
| Runtime | Node.js 24 (`node:sqlite`, `--experimental-strip-types`) | Zero native C++ build dependencies (`node-gyp` avoided), fast local SQLite WAL, native TS test execution |
| Retrieval & RAG | Okapi BM25 + SQLite `document_chunks` / `embedding_cache` + RRF ($k=60$) + Deterministic Reranker | Measurable hybrid uplift over lexical baseline with persistent caching, sub-15ms offline latency, and zero mandatory cloud infra |
| Optional AI Synthesis | Server-only `GEMINI_API_KEY` (`text-embedding-004`, `gemini-2.5-flash`) with deterministic fallback | Zero client key exposure, automatic fallback disclosures, verified chunk-level citations |
| Framework | Next.js 16 App Router + TypeScript 5 Strict | Preserves existing UI workstation while enabling server-only storage/ingestion boundaries |
| Security | Custom `safeFetch` + `sanitizeExternalText` + HMAC Cookie/Token Auth + `timingSafeEqual` | Eliminates SSRF, DNS rebinding, unsafe redirects, unauthenticated mutations, and prompt-injection vectors |

---

## 6. Extension Points for Phases 3–5 (`src/lib/architecture/extensions.ts` & `src/lib/research/retrieverInterface.ts`)

Clean TypeScript interfaces are already defined for future integration:
- **Retrieval**: `IntelligenceRetriever`, `EmbeddingProvider`, `VectorIndexAdapter` (RedisVL / pgvector), `RerankerProvider`.
- **Agentic & Tooling**: `AdkAgentSpec` (Google ADK), `McpToolDescriptor`, `SandboxExecutionRequest` (Docker).
- **Reliability & Memory**: `ModelArmorAdapter`, `ContextCacheAdapter` (Redis), `AgentMemoryStore`, `GraphRagProvider`, `HybridModelRouter` (Gemini Nano + Cloud).
