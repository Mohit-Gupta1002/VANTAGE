# VANTAGE 2.0 — System Architecture (Phases 1–5)

## 1. End-to-End Architecture Diagram

```
Public Sources (Devpost, Grants.gov, Confs.tech, Remotive, Arbeitnow, arXiv, HF Papers, HN)
   │  [safeFetch(): HTTPS-only, host allowlist, DNS private-IP check, redirect <=2, timeout/retries]
   ▼
Modular Ingestion & Normalization (`src/lib/ingestion/`)
   │  ├── sanitizeExternalText() HTML/prompt-injection stripper
   │  ├── canonicalizeUrl() + sha256 canonical ID + deadline expiration check
   │  └── Proactive Diff Engine (`src/lib/scheduler/briefing.ts`) [new opps + eligibility changes + deadlines]
   ▼
Storage Abstraction (`IntelligenceStore` -> `src/lib/storage/`)
   ├── PostgresIntelligenceStore (`postgresStore.ts`) -> Migrations 001..004, PgPool, Transactions
   │     ├── Space-isolated pgvector HNSW (`embedding_hash_256 vector(256)` vs `embedding_neural_768 vector(768)`)
   │     └── Indexed Recursive CTE Knowledge Graph (`queryKgSubgraph` -> `WITH RECURSIVE graph_hop`)
   ├── SqliteIntelligenceStore (`sqliteStore.ts`) -> Node 24 `node:sqlite` WAL + indexed SQL BFS
   ├── JsonFileIntelligenceStore (`jsonStore.ts`) -> Atomic rename fallback
   └── Non-Destructive Migrator (`migrateSqliteToPostgres.ts`) -> 11 tables + ID & SHA-256 content digests
   │
   ├──► Redis & Caching (`src/lib/cache/redisCache.ts` + `MemoryCacheFallback`)
   │      ├── Public query/freshness caching + post-ingestion cache invalidation
   │      ├── Distributed worker lock (`acquireLock` via `SET key val EX ttl NX`)
   │      └── Atomic Lua AI Spend & Rate Reservation (`reserveAiExecutionBudget` + `reconcileAiExecutionBudget`)
   │
   ├──► Persistent 3-Tier Agent Memory (`src/lib/memory/agentMemoryStore.ts`)
   │      └── `working` / `episodic` / `semantic` + consent gating + confirmed gate + single-operator boundary
   │
   ├──► Autonomous Scheduler & Briefings (`src/lib/scheduler/`, `scripts/worker.mjs`)
   │      └── Configurable/disable-able interval worker, 6 topic filters, strict opt-in external alert cap
   │
   ├──► Hybrid Edge-Cloud Router (`src/lib/models/hybridRouter.ts`, `browserNano.ts`)
   │      └── Deterministic local extraction/ranking vs authorized cloud Gemini + real Chrome Prompt API probe
   │
   ├──► Agentic Layer (`adk_service/`, `src/lib/mcp/tools.ts`, `src/lib/agents/orchestrator.ts`)
   │      └── Google ADK `SequentialAgent` + 13 read-only & 1 approval-gated MCP Zod tools + ModelArmorInspector
   │
   └──► OpenTelemetry & UI (`src/lib/observability/telemetry.ts`, `/api/health`, `/api/metrics`, Dark Workstation)
```

---

## 2. Core Subsystem Design Choices

1. **Indexed Knowledge Graph Traversal (`queryKgSubgraph`)**: Instead of pulling truncated global `LIMIT 400` slices, both PostgreSQL (`WITH RECURSIVE graph_hop` joined on `idx_kg_edges_source` / `idx_kg_edges_target`) and SQLite (iterative SQL `IN (...)` hop queries) expand strictly from query-linked seed entities and compute global incident node degrees for hub down-weighting (`1 / sqrt(degree / 2)`).
2. **Atomic AI Budget Reservation (`budget.ts`)**: Concurrent cloud Gemini or ADK requests execute a single-roundtrip Redis Lua script verifying `requestsLastHour + 1 <= maxRequestsPerHour` and `dailySpendUsd + reservedUsd <= maxDailyUsd` BEFORE calling external model endpoints, then reconcile (`reconcileAiExecutionBudget`) actual token spend or refund failed reservations.
3. **Why pgvector over RedisVL**: Vectors share PostgreSQL schema/transactions with opportunities, chunks, and metadata filters via HNSW cosine indexes (`embedding_hash_256` and `embedding_neural_768`), reserving Redis exclusively for hot query caching, distributed locks, and atomic Lua counters.
4. **Standards-Based Telemetry (`/api/health`, `/api/metrics`)**: Tracks W3C-compatible trace/span IDs, request latencies, auth failures, scheduled job health, tool errors, cache hit rates, and AI spend in JSON and Prometheus OpenMetrics text format without exposing private memory or hidden chain-of-thought.
5. **Multi-Service Docker Compose Topology (`docker-compose.yml`)**: `postgres` (`pgvector:pg16`) and `redis` (`redis:7-alpine`, authenticated via `REDIS_PASSWORD`) run exclusively on `vantage-internal` (`internal: true`); `vantage-adk` bridges `vantage-internal` and `vantage-egress` for optional Gemini API calls with zero host-exposed ports; `vantage-worker` runs autonomous syncs with `vantage-internal` + `vantage-egress`; `vantage-web` binds strictly to `127.0.0.1:3000`.
