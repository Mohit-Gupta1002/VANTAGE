# VANTAGE 2.0 — System Architecture

## 1. Before vs. After Architecture

### Previous Architecture (v0.1 MVP)
- **Client-coupled static data**: `src/app/page.tsx` imported `RAW_SIGNALS` and `SEED_OPPORTUNITIES` directly in client bundles.
- **Ephemeral memory**: `SAVED_OPPORTUNITIES_STORE` was an in-memory JS array reset on every server restart.
- **Unbounded fallback research**: `executeResearchQuery()` performed naive `.includes()` matching and silently fell back to returning the first 3 seed signals even when zero signals matched the query.
- **No external ingestion**: No adapters, no URL canonicalization, no deduplication, no deadline expiration tracking, and no SSRF/sanitization guardrails.

### New Architecture (v0.2 Phase 1)
```
Public Sources (8 Allowlisted HTTPS APIs / Feeds)
   │
   ▼  safeFetch() [HTTPS, Host Allowlist, DNS Private-IP Check, Timeout, Rate Limit]
Source Adapters (src/lib/ingestion/adapters/*)
   │
   ▼  sanitizeExternalText() + normalizeOpportunity() + deduplicateOpportunities()
Persistence Layer (IntelligenceStore -> SQLite WAL / Atomic JSON Fallback)
   │
   ├──► BM25 Lexical Research Engine (src/lib/research/bm25.ts + index.ts)
   ├──► Deterministic Quality + Personal Fit Ranker (src/lib/scoring.ts)
   └──► App Router REST APIs (/api/dashboard, /api/opportunities/*, /api/research, /api/ingestion/*)
           │
           ▼
        Workstation UI (LIVE / CACHED / EXPIRED / DEMO differentiation + Explanation Panel)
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

## 4. Technology Choices

| Layer | Choice | Rationale |
|---|---|---|
| Runtime | Node.js 24 (`node:sqlite`, `--experimental-strip-types`) | Zero native C++ build dependencies (`node-gyp` avoided), fast local SQLite WAL, native TS test execution |
| Retrieval Baseline | Pure TS Okapi BM25 (`BM25Ranker`) | Deterministic, zero-cost, explainable lexical ranking with sub-5ms query latency |
| Framework | Next.js 16 App Router + TypeScript 5 Strict | Preserves existing UI workstation while enabling server-only storage/ingestion boundaries |
| Security | Custom `safeFetch` + `sanitizeExternalText` + `timingSafeEqual` | Eliminates SSRF, DNS rebinding, unsafe redirects, and untrusted HTML/prompt-injection vectors |

---

## 5. Extension Points for Phases 2–5 (`src/lib/architecture/extensions.ts` & `src/lib/research/retrieverInterface.ts`)

Clean TypeScript interfaces are already defined for future integration:
- **Retrieval**: `IntelligenceRetriever`, `EmbeddingProvider`, `VectorIndexAdapter` (RedisVL / pgvector), `RerankerProvider`.
- **Agentic & Tooling**: `AdkAgentSpec` (Google ADK), `McpToolDescriptor`, `SandboxExecutionRequest` (Docker).
- **Reliability & Memory**: `ModelArmorAdapter`, `ContextCacheAdapter` (Redis), `AgentMemoryStore`, `GraphRagProvider`, `HybridModelRouter` (Gemini Nano + Cloud).
