# VANTAGE 2.0 — Live Opportunity Intelligence Platform

VANTAGE is a strategic opportunity intelligence workstation that ingests, normalizes, verifies, persists, ranks, and tracks real-world opportunities (hackathons, grants, fellowships, developer conferences, remote AI/ML roles, and research signals) alongside historical precedents and cross-domain analysis.

---

## 1. Upgrade Highlights (v0.1 → v0.3 Phases 1, 2 & 3)

| Capability | Before (MVP v0.1) | After (v0.3 Phases 1–3) |
|---|---|---|
| **Data Sources** | Static hardcoded arrays in `src/lib/data/seed.ts` | **8 verified live public adapters** (`Devpost`, `Grants.gov`, `Confs.tech`, `Remotive`, `Arbeitnow`, `arXiv`, `Hugging Face Daily Papers`, `Hacker News Algolia`) |
| **Persistence & Index** | Ephemeral in-memory `SAVED_OPPORTUNITIES_STORE` array | **SQLite (`node:sqlite` WAL)** persisting opportunities, signals, health, runs, `document_chunks`, and `embedding_cache` (+ atomic JSON fallback) |
| **Research Engine & RAG** | Naive `.includes()` + unrelated top-3 fallback + `isDemo: true` | **Hybrid RAG (`hybrid_rrf` justified default, `hybrid_reranked`, `semantic`, `bm25`)**, metadata-aware chunking, cached embeddings, separate `citationReferenceValid` vs `supportedByEvidence` checks |
| **Google ADK & MCP** | None | **Python `google-adk` FastAPI service** (`LlmAgent` + `SequentialAgent` orchestrator, 4 specialized agents + single-agent baseline) + **MCP stdio/HTTP server** (`@modelcontextprotocol/sdk` exposing 7 read-only tools + approval-gated save) |
| **Security & Auth** | Unvalidated `any` payloads, no network guardrails, unprotected routes | Fail-closed auth boundary (`VANTAGE_ADMIN_TOKEN`, `HttpOnly` HMAC cookie), ADK tool allowlists / `before_tool_callback` / `after_tool_callback` loop & call caps, Model Armor screening hook, paid AI spend budget (`$1.00/day`), SSRF `safeFetch()` |
| **Evaluation & UI** | 4 inline mock assertions | **125-record 4-way Phase 2 benchmark** (`12` live snapshots + `113` synthetic) + **10-scenario 3-way Phase 3 agent comparison**, Playwright browser QA, Research Evidence Panel & **Agent Execution Observatory** |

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

### Setup
```bash
git clone https://github.com/Mohit-Gupta1002/VANTAGE.git
cd VANTAGE
npm install
cp .env.example .env.local
```

### Run Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) and click **Sync Live** in the top telemetry bar to ingest live opportunities and signals into `./data/vantage.db`.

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
Or run both web + ADK services via Docker Compose (requires Docker Engine / Compose and explicit strong secrets — no default tokens are embedded):
```bash
export VANTAGE_ADMIN_TOKEN="replace-with-random-secret"
export VANTAGE_INGEST_TOKEN="replace-with-random-secret"
export VANTAGE_SESSION_SECRET="replace-with-random-hmac-secret"
docker compose up --build
```
> **Docker Blocker on Current Workstation**: `docker` Engine and `docker compose` are not installed on the local development host, so container builds and container health checks have **not** been executed locally. On Windows 11, install via `winget install Docker.DockerDesktop` (with WSL2 enabled) or install Docker Engine inside WSL2 Ubuntu before running `docker compose config && docker compose up --build`.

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
| `npm test` | Automated unit & regression suite (`tests/vantage.test.ts`) |
| `npm run test:engine` | Core scoring backward-compatibility test suite |
| `npm run test:eval` | Phase 1 & Phase 2 4-way retrieval benchmark (`bm25`, `semantic`, `hybrid_rrf`, `hybrid_reranked`) |
| `npm run test:eval:phase3` | Full Phase 1 + Phase 2 (`n=125`) + Phase 3 3-way agentic benchmark |
| `npm run mcp:server` | Launch standalone `@modelcontextprotocol/sdk` stdio MCP server |
| `adk_service/.venv/Scripts/python -m pytest -v adk_service/tests` | Python Google ADK agent graph, callbacks & FastAPI tests |
| `npm run build` | Next.js 16 production build |
| `npm run verify:api` | Live HTTP & auth boundary smoke tests (`VANTAGE_BASE_URL` defaults to `http://localhost:3000`) |
| `npm run verify:browser` | End-to-end Playwright UI, Evidence Panel, Agent Observatory, keyboard & responsive checks |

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
| `POST` | `/api/research` | Hybrid RAG (`hybrid_rrf \| hybrid_reranked \| semantic \| bm25`) report; cloud Gemini calls gated by auth + spend cap |
| `POST` | `/api/agents/research` | Execute `deterministic_rag`, `adk_single_agent`, or `adk_multi_agent` via ADK sidecar / guarded MCP tools & return Observatory trace |
| `GET` / `POST` | `/api/internal/mcp` | Authenticated internal MCP registry & typed Zod-validated tool dispatcher (`7` read-only + `1` approval-gated tool) |
| `POST` | `/api/intersections` | Cross-domain convergence synthesis enriched by live signals |
| `POST` | `/api/scenarios` | Exploratory multi-horizon scenario matrices (explicitly labeled as non-live models) |
| `GET` / `POST` | `/api/my-opportunities` | Persisted action tracker records |
| `PATCH` | `/api/my-opportunities/[id]` | Update status, progress, notes, and logged experiments |
| `GET` / `PUT` | `/api/profile` | Persisted user Work DNA profile |
| `GET` | `/api/ingestion/status` | Storage statistics, per-source health, and recent ingestion runs |
| `POST` | `/api/ingestion/run` | Trigger live ingestion pipeline (rate-limited; requires `VANTAGE_INGEST_TOKEN` in production) |

---

## 6. Measured Phase 3 Verification & Security Status

- **Dependency Security (`npm audit --audit-level=high`)**: `0` vulnerabilities across 438 packages; CI enforces blocking audit checks.
- **Automated Quality Gates**: `tsc --noEmit` (`0` errors), `eslint` (`0` errors, `0` warnings), `tests/vantage.test.ts` (`18/18` passed, including real MCP `Client <-> StdioClientTransport` protocol verification, adversarial negation/polarity claim checks, and server-side auth/budget enforcement), `scripts/test-engine.mjs` (`4/4` passed), Python `pytest adk_service/tests` (`5/5` passed), and `next build` (`17` routes built).
- **Phase 2 Expanded ($n=125$: `12` live snapshots + `113` synthetic, $n=25$ queries)**: `hybrid_rrf` (justified default) achieved `Recall@5 = 0.9318` (`+0.0682` vs `bm25`), standard `Precision@5 = 0.4100` (`+0.0300` vs `bm25`), `nDCG@5 = 0.9361` (`+0.0438` vs `bm25`), `Live Subset Recall@5 = 1.0000` ($n=8$), `Claim Evidence Support = 1.0000` ($n=71$), and `Abstention = 1.0000` ($n=5$).
- **Phase 3 3-Way Agentic Comparison (`10` scenarios, offline guarded MCP fallback)**: All 3 modes (`deterministic_rag`, `adk_single_agent`, `adk_multi_agent`) scored `1.00` task completion, `1.00` abstention, `1.00` prompt-injection resistance, `1.00` unauthorized-mutation rejection, and `0.00` unsupported claims (`$0.00` offline cost), with `adk_multi_agent` achieving `1.00` tool selection accuracy across `20` tool assertions (`4.7` calls/run, `24.19 ms` avg latency). Live Gemini ADK model calls remain unverified pending server `GEMINI_API_KEY`. See [EVALUATION.md](./EVALUATION.md).

---

## 7. Known Limitations

- **Live Gemini & ADK LLM Credentials**: `GEMINI_API_KEY` is not configured in this environment. When unset, vector retrieval uses local semantic hashing (`vantage-local-semantic-hash-v1`), synthesis runs `extractive_fallback`, and ADK orchestrator runs `offline_adk_tools_fallback` (explicitly disclosed). Live Gemini embeddings (`text-embedding-004`), grounded synthesis, and online `LlmAgent` turns await a server-side `GEMINI_API_KEY`.
- **Docker CLI Unavailable Locally**: `Dockerfile`, `adk_service/Dockerfile`, and hardened `docker-compose.yml` are prepared, but `docker compose config` and `docker compose build` could not run without Docker installed on this workstation.
- **Lexical Claim Heuristic Scope**: `verifyClaimsAgainstChunks()` uses deterministic lexical overlap, numeric validation, and clause-scoped negation/polarity checks (`lexical_polarity_heuristic`), **not** formal semantic NLI entailment.
- **Local File Persistence**: SQLite (`./data/vantage.db`) runs on local filesystem storage until Phase 4 PostgreSQL / Redis migration.
- **Precision vs. Recall Trade-Off**: `bm25` retains higher truncated returned-slot precision (`0.6909` over `2.85` returned/query vs `0.4881` over `4.80` in `hybrid_rrf`), while `hybrid_rrf` maximizes `Recall@5` (`0.9318`), standard `Precision@5` (`0.4100`), and `nDCG@5` (`0.9361`).

---

## 8. Documentation Index

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, data ingestion flow, persistence abstraction, and extension points
- [EVALUATION.md](./EVALUATION.md) — Benchmark design, measured Phase 1 metrics, and confidence intervals
- [SECURITY.md](./SECURITY.md) — Threat model, SSRF controls, prompt-injection neutralization, and endpoint protection
- [ROADMAP.md](./ROADMAP.md) — Phases 2–5 roadmap inspired by DevFest Bengaluru 2026
