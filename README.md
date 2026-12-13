# VANTAGE 2.0 — Live Opportunity Intelligence Platform

VANTAGE is a strategic opportunity intelligence workstation that ingests, normalizes, verifies, persists, ranks, and connects real-world opportunities (hackathons, grants, fellowships, developer conferences, remote AI/ML roles, and research signals) across a persistent Knowledge Graph, hybrid/Graph RAG retrieval, Google ADK orchestration, and long-term agent memory.

---

## 1. Upgrade Highlights (v0.1 -> v0.4 Phases 1–4)

| Capability | Before (MVP v0.1) | After (v0.4 Phases 1–4) |
|---|---|---|
| **Data Sources** | Static hardcoded arrays in `src/lib/data/seed.ts` | **8 verified live public adapters** (`Devpost`, `Grants.gov`, `Confs.tech`, `Remotive`, `Arbeitnow`, `arXiv`, `Hugging Face Daily Papers`, `Hacker News Algolia`) |
| **Persistence & Vectors** | Ephemeral in-memory `SAVED_OPPORTUNITIES_STORE` array | **Storage abstraction (`IntelligenceStore`)** supporting **PostgreSQL + pgvector** (`PostgresIntelligenceStore`, versioned migrations `001..004`, space-isolated HNSW `vector(256)` & `vector(768)`), **SQLite (`node:sqlite` WAL)**, and **Atomic JSON** + non-destructive SQLite->Postgres migration |
| **Caching & Agent Memory** | None | **Redis (`VantageCacheService`)** + atomic distributed rate/spend counters + automatic fallback cache + user/workspace-isolated **3-tier `AgentMemoryStore`** (`working`, `episodic`, `semantic`) with explicit user consent & inferred-vs-confirmed boundaries |
| **Knowledge Graph & Graph RAG** | None | Persistent entity-relationship graph (`kg_entities`, `kg_edges`, alias normalization, provenance tracking, bounded multi-hop CTE) + **Graph RAG (`graph_rag`)** achieving `nDCG@5 = 0.9483` over `hybrid_rrf` (`0.9441`) and `bm25` (`0.9027`) |
| **Google ADK & MCP** | None | **Python `google-adk` FastAPI orchestrator** (`vantage_egress` + internal bridge) & **MCP stdio/HTTP server** (`@modelcontextprotocol/sdk` exposing **13 read-only tools + 1 approval-gated save**) covering discovery, RAG, Graph RAG, and memory |
| **Security & Evaluation** | Unvalidated `any` payloads, no network guardrails, 4 mock assertions | Fail-closed auth (`VANTAGE_ADMIN_TOKEN`, HMAC cookies), parameterized SQL, tenant-scoped caches, AI spend caps, `safeFetch()` SSRF protection, and **138-record Phase 4 benchmark suite** + Postgres/Redis CI service testing |

---

## 2. Verified Live Source Registry

All external HTTP calls are restricted to allowlisted HTTPS hosts via `src/lib/ingestion/registry.ts` and `src/lib/security/network.ts`:

1. **Devpost Hackathons & Competitions** (`devpost.com`) — Hackathons, themes, submission deadlines, prizes, online & regional events.
2. **Grants.gov Federal Solicitations** (`api.grants.gov`) — Posted research/innovation/fellowship grants with official agency IDs and close dates.
3. **Confs.tech Open Conference Data** (`raw.githubusercontent.com`) — Developer conferences (2026–2027) including India/Bengaluru, global & online tracks, and CFP deadlines.
4. **Remotive Remote Tech Roles** (`remotive.com`) — International remote AI/ML & software roles.
5. **Arbeitnow Tech & Remote Board** (`www.arbeitnow.com`) — Remote & international AI/ML roles and internships.
6. **arXiv CS.AI & CS.LG Preprints** (`export.arxiv.org`) — Timestamped AI/ML research signals.
7. **Hugging Face Daily Papers** (`huggingface.co`) — Curated daily AI/ML papers with community signal counts.
8. **Hacker News Opportunity Signals** (`hn.algolia.com`) — Fellowships, grants, incubators, and Bengaluru/India tech signals.

---

## 3. Installation & Startup

### Prerequisites
- **Node.js `>= 22.15` (verified on `v24.15.0`)** — uses built-in `node:sqlite` and native TypeScript type stripping.
- **npm** (`>= 10`).
- **Optional Production Backends**: PostgreSQL 16 + `pgvector` and Redis 7 (when `DATABASE_URL` is unset, VANTAGE runs locally on SQLite `./data/vantage.db` and in-process fallback cache).

### Setup
```bash
git clone https://github.com/Mohit-Gupta1002/VANTAGE.git
cd VANTAGE
npm install
cp .env.example .env.local
```

### Run Local Development Server (SQLite + Local Fallback Cache)
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) and click **Sync Live** in the top telemetry bar to ingest live opportunities and build both vector chunks and the persistent Knowledge Graph.

### PostgreSQL + pgvector Migration Utility
```bash
# Configure DATABASE_URL in .env.local (e.g. postgresql://user:pass@localhost:5432/vantage)
# Runs versioned schema migrations (001..004) and copies opportunities, signals, chunks, embeddings, profile, memory, and KG non-destructively:
npm run db:migrate:pg -- --sqlite ./data/vantage.db --dry-run
npm run db:migrate:pg -- --sqlite ./data/vantage.db
```

### Optional Python Google ADK Orchestrator & MCP Server
```bash
# 1. Start Next.js workstation (port 3000)
npm run dev

# 2. (Optional) Start Python Google ADK FastAPI orchestrator (port 8001)
python -m venv adk_service/.venv
adk_service/.venv/Scripts/pip install -r adk_service/requirements.txt
adk_service/.venv/Scripts/uvicorn adk_service.main:app --host 127.0.0.1 --port 8001

# 3. (Optional) Start standalone MCP stdio server
npm run mcp:server
```
Or launch the hardened multi-service stack (`web`, `vantage-adk`, `postgres` `pgvector/pgvector:pg16`, and `redis:7-alpine`) via Docker Compose (explicit strong credentials required — no defaults embedded):
```bash
export VANTAGE_ADMIN_TOKEN="replace-with-random-secret"
export VANTAGE_INGEST_TOKEN="replace-with-random-secret"
export VANTAGE_SESSION_SECRET="replace-with-random-hmac-secret"
export POSTGRES_PASSWORD="replace-with-random-db-secret"
export REDIS_PASSWORD="replace-with-random-redis-secret"
docker compose up --build
```
> **Docker Blocker on Local Workstation**: `docker` Engine and `docker compose` are not installed on this Windows host, so container builds and live local container execution remain unexecuted here. GitHub Actions CI separately verifies real `pgvector/pgvector:pg16` and `redis:7-alpine` service containers in `verify-postgres-redis`.

### Production Build & Start
```bash
npm run build
npm run start
```

---

## 4. Verification Commands

| Command | Purpose |
|---|---|
| `npm run typecheck` | Strict TypeScript check (`tsc --noEmit`) |
| `npm run lint` | ESLint across all app, API, and library files |
| `npm test` | Automated unit & regression suite (`tests/vantage.test.ts` — 22 suites) |
| `npm run test:engine` | Core scoring backward-compatibility test suite |
| `npm run test:eval` | Phase 1 & Phase 2 4-way retrieval benchmark (`bm25`, `semantic`, `hybrid_rrf`, `hybrid_reranked`) |
| `npm run test:eval:phase3` | Full Phase 1 + Phase 2 + Phase 3 3-way agentic benchmark |
| `npm run test:eval:phase4` | Full Phase 1–4 benchmark (`138` records, `bm25` vs `hybrid_rrf` vs `graph_rag`, KG & Memory adversarial checks) |
| `npm run db:migrate:pg` | Non-destructive SQLite-to-PostgreSQL+pgvector migration CLI (`--dry-run` supported) |
| `npm run mcp:server` | Launch standalone `@modelcontextprotocol/sdk` stdio MCP server |
| `adk_service/.venv/Scripts/python -m pytest -v adk_service/tests` | Python Google ADK agent graph, callbacks & FastAPI tests |
| `npm run build` | Next.js 16 production build (20 routes) |
| `npm run verify:api` | Live HTTP, Graph, Memory, History & auth boundary smoke tests |
| `npm run verify:browser` | End-to-end Playwright UI, Knowledge Graph Explorer, Agent Memory & Observatory checks |

---

## 5. API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/dashboard?mode=auto\|live\|demo` | Strategic briefing, source health summary, top ranked opportunities, signals |
| `GET` | `/api/signals` | Filterable signals (`domain`, `geography`, `signalType`, `minEvidenceQuality`, `freshness`, `mode`, `q`) |
| `POST` | `/api/opportunities/discover` | Filter, BM25-search, and rank opportunities with personal fit & explanation panels |
| `GET` | `/api/opportunities/[id]` | Detailed opportunity dossier enriched with personal fit |
| `POST` | `/api/opportunities/[id]/evaluate` | Re-evaluate opportunity with custom dimension weights or profile |
| `GET` | `/api/auth/session` | Workstation auth status & unlock (`POST` sets HMAC-SHA256 HttpOnly cookie, `DELETE` locks) |
| `POST` | `/api/research` | Hybrid & Graph RAG (`hybrid_rrf \| graph_rag \| hybrid_reranked \| semantic \| bm25`) report with cache & trace |
| `POST` | `/api/agents/research` | Execute `deterministic_rag`, `adk_single_agent`, or `adk_multi_agent` (with `enableGraphRag`) + Observatory trace |
| `GET` / `POST` | `/api/internal/mcp` | Authenticated internal MCP registry & typed Zod dispatcher (`13` read-only + `1` approval-gated tool) |
| `GET` / `POST` | `/api/graph` | Knowledge Graph explorer, entity alias lookup, bounded 1–2 hop subgraph & verified/inferred filter |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/memory` | Authenticated user/workspace-isolated `AgentMemoryStore` CRUD, explicit consent toggle & preference updates |
| `GET` / `DELETE` | `/api/history` | Authenticated research session history & episodic trace viewer |
| `POST` | `/api/intersections` | Cross-domain convergence synthesis enriched by live signals |
| `POST` | `/api/scenarios` | Exploratory multi-horizon scenario matrices (explicitly labeled as non-live models) |
| `GET` / `POST` | `/api/my-opportunities` | Persisted action tracker records |
| `PATCH` | `/api/my-opportunities/[id]` | Update status, progress, notes, and logged experiments |
| `GET` / `PUT` | `/api/profile` | Persisted user Work DNA profile |
| `GET` | `/api/ingestion/status` | Storage statistics, per-source health, and recent ingestion runs |
| `POST` | `/api/ingestion/run` | Trigger live ingestion pipeline (re-indexes vectors + extracts KG entities; auth & rate-limited) |

---

## 6. Measured Phase 4 Verification & Security Status

- **Dependency Security (`npm audit --audit-level=high`)**: `0` high/critical vulnerabilities across installed packages; CI enforces blocking audit checks across `verify`, `verify-postgres-redis`, and `verify-adk-python`.
- **Automated Quality Gates**: `tsc --noEmit` (`0` errors), `eslint` (`0` errors, `0` warnings), `tests/vantage.test.ts` (`22/22` passed), `scripts/test-engine.mjs` (`4/4` passed), Python `pytest adk_service/tests` (`5/5` passed), and `next build` (`20` routes built cleanly).
- **Phase 4 Benchmark (`n = 138` records: `12` live + `126` curated/domain synthetic, `31` held-out queries)**: `graph_rag` achieved `nDCG@5 = 0.9483` (`hybrid_rrf = 0.9441`, `bm25 = 0.9027`), `Recall@5 = 0.9434` (`+0.0755` over `bm25`), `Multi-Hop Recall@5 = 1.0000`, `Claim Evidence Support = 1.0000` (`n=104`), `537` KG entities / `1,089` edges, `1.0000` alias normalization (`n=4`), `1.0000` verified-edge precision (`n=20`), `1.0000` adversarial false-relationship rejection (`n=2`), `0` cross-user memory leakage, `1.00` warmed cache hit rate, and `10/10` concurrent research executions (`371.29 ms`). See [EVALUATION.md](./EVALUATION.md).

---

## 7. Known Limitations

- **Live Gemini & ADK LLM Credentials**: `GEMINI_API_KEY` is unset on the local workstation and GitHub CI runner. Neural `gemini_neural_768` (`text-embedding-004`) indexing, online Gemini synthesis, and online ADK `LlmAgent` turns await a server-side `GEMINI_API_KEY`; deterministic `local_semantic_hash_256`, `extractive_fallback`, and `offline_adk_tools_fallback` run cleanly at `$0.00` USD and are transparently labeled.
- **Local vs. Container PostgreSQL/Redis Execution**: PostgreSQL and Redis daemons are not installed locally on Windows (and Docker CLI is absent locally), so local storage & cache unit tests validate SQL/ACL logic via protocol-accurate in-process PostgreSQL/Redis test doubles while CI job `verify-postgres-redis` validates live `pgvector/pgvector:pg16` + `redis:7-alpine` containers.
- **Lexical Claim Heuristic Scope**: `verifyClaimsAgainstChunks()` uses `lexical_polarity_heuristic`, not formal semantic NLI entailment.
- **Local File Persistence Caveat**: Single-node SQLite (`./data/vantage.db`) remains active when `DATABASE_URL` is unset; multi-instance serverless deployments should enable PostgreSQL (`DATABASE_URL`) + Redis (`REDIS_URL`).

---

## 8. Documentation Index

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, PostgreSQL/pgvector schema, Redis cache vs RedisVL decision, Agent Memory, Knowledge Graph & Graph RAG
- [EVALUATION.md](./EVALUATION.md) — Benchmark methodology, Phases 1–4 measured results, Postgres vs SQLite & Graph RAG comparisons
- [SECURITY.md](./SECURITY.md) — SSRF, auth, budget caps, tenant-isolated cache/memory, SQL parameterization & Docker network split
- [ROADMAP.md](./ROADMAP.md) — Phases 1–4 summary and upcoming Phase 5 roadmap
