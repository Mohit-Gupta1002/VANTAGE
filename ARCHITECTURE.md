# VANTAGE 2.0 — System Architecture

## 1. Before vs. After Architecture

### Previous Architecture (v0.1 MVP)
- **Client-coupled static data**: `src/app/page.tsx` imported `RAW_SIGNALS` and `SEED_OPPORTUNITIES` directly in client bundles.
- **Ephemeral memory**: `SAVED_OPPORTUNITIES_STORE` was an in-memory JS array reset on every server restart.
- **Unbounded fallback research**: `executeResearchQuery()` performed naive `.includes()` matching and silently fell back to returning the first 3 seed signals even when zero signals matched the query.
- **No external ingestion, RAG, memory, or graph**: No adapters, no deduplication, no vector index, no cross-domain graph, and no session isolation.

### New Architecture (v0.4 Phases 1–4 Persistent & Graph Intelligence)
```
Public Sources (8 Allowlisted HTTPS APIs / Feeds)
   │
   ▼  safeFetch() [HTTPS, Host Allowlist, DNS Private-IP Check, Timeout, Rate Limit]
Source Adapters (src/lib/ingestion/adapters/*)
   │
   ▼  sanitizeExternalText() + normalizeOpportunity() + deduplicateOpportunities()
Storage Abstraction (IntelligenceStore -> src/lib/storage/)
   │   ├── Primary Cloud/Prod: PostgresIntelligenceStore (pg Pool + pgvector HNSW + Migrations 001..004)
   │   ├── Primary Local:      SqliteIntelligenceStore (node:sqlite WAL)
   │   └── Fallback:           JsonFileIntelligenceStore (atomic rename + write lock)
   │
   ├──► Post-Ingestion Vector Indexer (space-isolated: local_semantic_hash_256 OR gemini_neural_768)
   ├──► Post-Ingestion Knowledge Graph Extractor (src/lib/graph/extractor.ts)
   │      └── Entity Alias Resolution + Provenance (verified_evidence vs inferred_hypothesis) -> kg_entities / kg_edges
   ├──► Redis Cache & Budget Layer (src/lib/cache/redisCache.ts + MemoryCacheFallback)
   │      └── Query cache, source freshness cache, sliding-window rate/budget atomic INCRBYFLOAT
   ├──► Persistent 3-Tier Agent Memory (src/lib/memory/agentMemoryStore.ts)
   │      └── Working, Episodic & Semantic memory (strict user/workspace isolation + explicit consent gate)
   ├──► Retrieval & Synthesis Engine (BM25 + pgvector/cosine + RRF + Graph RAG Multi-Hop Expansion)
   ├──► MCP Layer (13 Read-Only Zod Tools + Approval-Gated propose_save_opportunity)
   ├──► Python Google ADK Service (vantage-internal + vantage-egress networks, before/after callbacks, ModelArmor)
   └──► Workstation UI (Knowledge Graph Explorer, Memory & Consent Panel, Evidence Panel & Observatory)
```

---

## 2. Data Ingestion & Persistence (`src/lib/ingestion/` & `src/lib/storage/`)

1. **Source Registry & Guarded Adapters**: Declares approved public HTTPS hosts (`src/lib/ingestion/registry.ts`), strips HTML/injection markers via `sanitizeExternalText()`, generates canonical SHA-256 IDs (`opp-live-<hash>`), marks past deadlines expired, and isolates per-source failures.
2. **PostgreSQL & Versioned Migrations (`src/lib/storage/postgresStore.ts`, `migrations.ts`)**:
   - **Migration `001_initial_core`**: `opportunities`, `signals`, `source_health`, `ingestion_runs`, `user_profiles`, `user_opportunities`.
   - **Migration `002_rag_and_pgvector`**: `document_chunks`, `embedding_cache`, and dual space-isolated vector columns (`vector_hash_256 vector(256)` + `vector_neural_768 vector(768)`) with HNSW cosine indexes (`vector_cosine_ops`) so `local_semantic_hash_256` and `gemini_neural_768` vectors are never mixed in the same similarity space.
   - **Migration `003_agent_memory_and_history`**: `agent_sessions`, `research_history`, `agent_memories`, `user_feedback`, `consent_settings` (scoped by `user_id` + `workspace_id`).
   - **Migration `004_knowledge_graph`**: `kg_entities`, `kg_edges`, `kg_entity_aliases` with provenance fields (`extraction_method`, `verification_status`, `evidence_excerpt`, `source_record_id`, `confidence`), self-loop CHECK constraint (`source_entity_id <> target_entity_id`), and GIN/btree traversal indexes.
3. **Non-Destructive Migration Utility (`src/lib/storage/migrateSqliteToPostgres.ts`, `scripts/migrate-pg.mjs`)**: Supports `--dry-run`, transactional upserts (`ON CONFLICT DO UPDATE` without wiping existing rows), and post-copy row-count integrity verification.

---

## 3. Caching Layer & RedisVL Decision (`src/lib/cache/redisCache.ts`)

- **`VantageCacheService` (`ioredis` + automatic `MemoryCacheFallback`)**:
  - Caches public query results (`vantage:v4:qcache:<mode>:<hash>`), source freshness telemetry (`5m` TTL), research context, and atomic execution counters (`rateLimitCheck`, `reserveSpendAtomic`) with automatic batch invalidation (`invalidateQueryCaches()`) after every ingestion run.
  - Private agent sessions and user memory entries are keyed strictly by `(userId, workspaceId)` and never shared across unrelated sessions.
- **Why pgvector over RedisVL for VANTAGE Phase 4**: Evaluating RedisVL against `pgvector` showed that storing `document_chunks` + `embedding_cache` + relational metadata filters (`category`, `geography`, `isExpired`) alongside ACID transactions inside PostgreSQL avoids duplicating vector state across two engines while keeping single-digit millisecond cosine similarity search via HNSW indexes. Redis therefore focuses strictly on volatile hot caching, distributed rate limiting, and atomic AI spend accounting.

---

## 4. Persistent Agent Memory (`src/lib/memory/agentMemoryStore.ts`)

`AgentMemoryStore` implements three isolated tiers per `(userId, workspaceId)`:
1. **Working Memory (`working`)**: Short-lived current task context & active exploration focus (24h retention).
2. **Episodic Memory (`episodic`)**: Completed research briefings, verified claim counts, and saved/dismissed opportunity feedback (`user_feedback`).
3. **Semantic Memory (`semantic`)**: Durable user preferences, strategic focus tags, and validated domain notes.

- **Consent & Epistemic Hygiene**: All memory capture/updates consult explicit per-workspace consent flags (`allowWorkingMemory`, `allowEpisodicHistory`, `allowSemanticPreferences`, `allowInferredSuggestions`). Any automatically suggested item starts as `status: "inferred"` and is never promoted to `status: "confirmed"` without explicit user confirmation in `PATCH /api/memory` or `ProfileSettingsView.tsx`.

---

## 5. Knowledge Graph & Graph RAG (`src/lib/graph/`)

1. **Entity Extraction & Alias Normalization (`extractor.ts`)**: Extracts typed entities (`opportunity`, `organization`, `technology`, `industry`, `skill`, `research_topic`, `university`, `geography`, `government_program`, `regulation`, `historical_event`) with canonical alias mapping (e.g., `Bangalore` -> `geography:bengaluru`, `DPDP Act` -> `regulation:india dpdp act`) and duplicate deduplication.
2. **Bounded Multi-Hop Traversal (`traversal.ts`)**: Executes SQL recursive CTEs in Postgres (`POSTGRES_BOUNDED_TRAVERSAL_SQL`, max depth 3, max fanout capped) and equivalent in-memory adjacency traversal in SQLite/JSON stores. Separates **`verified_evidence`** edges (supported by ingested records) from **`inferred_hypothesis`** co-occurrence edges and exposes `verifiedOnly` filtering.
3. **Graph RAG Pipeline (`graphRag.ts`)**:
   - Links query entities (anchored strictly to high-specificity concepts when present so generic hubs do not trigger false positives on out-of-domain queries).
   - Expands 1–2 hop neighborhoods via BFS, extracts connected paths, applies degree-normalized specificity boosts on top of `hybrid_rrf` scores, retrieves linked cross-domain evidence chunks, and constructs explicit, evidence-grounded hypotheses citing underlying source records.

---

## 6. ADK, MCP & Docker Networking (`adk_service/` + `src/lib/mcp/` + `docker-compose.yml`)

- **MCP Tools (`13` Read-Only + `1` Gated Save)**: Adds `search_knowledge_graph`, `get_entity_relationships`, `retrieve_connected_evidence`, `retrieve_agent_memory` (auth-gated), `get_previous_research` (auth-gated), and `find_cross_domain_opportunities` alongside existing Phase 3 tools.
- **Docker Compose Dual-Network Egress Fix**:
  - `postgres` (`pgvector/pgvector:pg16`) and `redis:7-alpine` sit exclusively on `vantage-internal` (`internal: true`) with zero published host ports.
  - `vantage-adk` joins both `vantage-internal` (internal web-to-ADK RPC) and `vantage-egress` (outbound HTTPS to `generativelanguage.googleapis.com` for live Gemini ADK execution) with zero host-exposed ports, `read_only: true`, `cap_drop: [ALL]`, and non-root container execution.

---

## 7. Remaining Phase 5 Extension Points (`src/lib/architecture/extensions.ts`)

- `HybridModelRouter` (edge Gemini Nano vs. cloud Gemini routing) and scheduled background cron automation remain scoped strictly to **Phase 5**.
