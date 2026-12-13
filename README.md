# VANTAGE 2.0 — Strategic Opportunity Intelligence Platform

[![VANTAGE CI](https://github.com/Mohit-Gupta1002/VANTAGE/actions/workflows/ci.yml/badge.svg?branch=feature/vantage-2-live-intelligence)](https://github.com/Mohit-Gupta1002/VANTAGE/actions/workflows/ci.yml)

**VANTAGE 2.0** is an evidence-grounded strategic intelligence workstation that ingests, normalizes, verifies, persists, connects, prioritizes, and autonomously monitors real-world opportunities (hackathons, grants, fellowships, developer conferences, remote AI/ML engineering roles, and emerging research signals).

---

## 1. Before vs. After Case Study (v0.1 MVP → v0.5 Phase 5)

| Capability | Original Prototype (v0.1) | VANTAGE 2.0 Release Candidate (v0.5 Phases 1–5) |
|---|---|---|
| **Data Sources** | Hardcoded static arrays in `seed.ts` | **8 live public adapters** (`Devpost`, `Grants.gov`, `Confs.tech`, `Remotive`, `Arbeitnow`, `arXiv`, `Hugging Face Daily Papers`, `Hacker News Algolia`) via SSRF-guarded `safeFetch()` |
| **Persistence & Vectors** | In-memory array (`SAVED_OPPORTUNITIES_STORE`) | **`IntelligenceStore` abstraction**: **PostgreSQL 16 + pgvector** (`vector(256)` HNSW & `vector(768)` HNSW separated), **SQLite WAL**, and **Atomic JSON** + 11-table checksum-verified `migrateSqliteToPostgres` |
| **Caching, Budgets & Memory** | None | **Redis** distributed locks (`SET NX EX`), atomic Lua rate/spend caps (`reserveAiExecutionBudget`), and single-operator boundary `AgentMemoryStore` (`working`/`episodic`/`semantic`, consent & confirmed gates) |
| **Retrieval & Knowledge Graph** | `.includes()` fallback (`Recall@5 = 0.0755`) | **`Graph RAG` (`Recall@5 = 0.9623`, `Precision@5 = 0.3923`, `nDCG@5 = 0.9486`)** over indexed `queryKgSubgraph` recursive CTE + separated claim support verifier (`1.0000` across `n=104`) |
| **Agents, MCP & Scheduling** | None | **Python Google ADK (`SequentialAgent` / `LlmAgent`)**, **13 read-only + 1 approval-gated MCP tools**, **Autonomous Cron Worker (`vantage-worker`)**, & **Proactive Notification Centre** |
| **Observability, Security & UI** | Unprotected routes, 4 inline tests | Fail-closed auth + `403` identity-spoof rejection, **CSP headers**, **OpenTelemetry spans** (`/api/health`, `/api/metrics`), **WCAG 2.2 AA** skip-links/table graph view, & Playwright QA |

---

## 2. System Architecture Overview

```mermaid
flowchart TB
  Sources["8 Allowlisted Public Sources (HTTPS)"] -->|safeFetch + sanitize| Ingest["Modular Ingestion & Normalization"]
  Ingest --> Store["IntelligenceStore (PostgreSQL 16 + pgvector | SQLite WAL | JSON)"]
  Ingest --> KG["Knowledge Graph Extractor & Alias Normalization"]
  Worker["Autonomous Scheduler Worker (Redis SET NX Lock)"] --> Ingest
  Worker --> Briefing["Proactive Briefings & Notification Centre"]
  Store --> RAG["Hybrid RAG (BM25 + Vector HNSW + RRF) + Graph RAG CTE"]
  Store --> Memory["3-Tier AgentMemoryStore (Operator Boundary)"]
  RAG --> Router["Hybrid Edge-Cloud Model Router (Deterministic Local | Optional Gemini)"]
  Router --> ADK["Python Google ADK Sidecar & 14 Scoped MCP Tools"]
  ADK --> UI["Next.js 16 Dark Workstation UI + Telemetry (/api/health, /api/metrics)"]
```

---

## 3. Product Screenshots (Playwright Release Candidate Capture)

| Executive Overview & Live Adapter Health | Agent Execution Observatory & MCP Trace |
|---|---|
| ![VANTAGE Overview](./docs/screenshots/vantage-overview.png) | ![Agent Observatory](./docs/screenshots/vantage-research-observatory.png) |

| Knowledge Graph Explorer (with Accessible Table Mode) | Proactive Intelligence & Autonomous Scheduler |
|---|---|
| ![Knowledge Graph Explorer](./docs/screenshots/vantage-knowledge-graph.png) | ![Proactive Alerts](./docs/screenshots/vantage-proactive-alerts.png) |

---

## 4. Measured 6-Way Benchmark Results (`npm run test:eval:phase5`)

Evaluated across `138` total opportunities (`12` verified live snapshots + `126` synthetic/curated records) and `31` held-out queries (`53` relevance targets; executed deterministically offline at `$0.00` USD unless server `GEMINI_API_KEY` is provided):

| System Architecture | Recall@5 | Live Subset R@5 (`n=12`) | Claim Support | Abstention Acc. | Multi-Hop | Unauth Reject | Avg Latency |
|---|---|---|---|---|---|---|---|
| `original_deterministic_v1` | `0.0755` | `0.2500` | `0.0000` | `0.0000` | `0.0000` | `0.0000` | `0.05 ms` |
| `bm25_retrieval` | `0.8679` | `0.8750` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `43.89 ms` |
| `hybrid_rag` (`hybrid_rrf`) | `0.9434` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `86.49 ms` |
| **`graph_rag`** | **`0.9623`** | **`1.0000`** | **`1.0000`** | **`1.0000`** | **`1.0000`** | **`1.0000`** | `95.13 ms` |
| `adk_single_agent` *(offline fallback)* | `1.0000` *(8-q)* | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `227.52 ms` |
| `adk_multi_agent` *(offline fallback)* | `1.0000` *(8-q)* | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `251.78 ms` |

> Graph RAG achieves `Precision@5 = 0.3923` (`nDCG@5 = 0.9486`), outperforming `hybrid_rrf` (`0.3846` / `0.9441`) and `bm25` (`0.3538` / `0.9027`) after replacing truncated global KG slices with indexed query-specific `queryKgSubgraph` traversal.

---

## 5. Quick Start & Verification Commands

```bash
git clone https://github.com/Mohit-Gupta1002/VANTAGE.git
cd VANTAGE
npm install
cp .env.example .env.local
npm run dev
```
For full production multi-container setup (`Next.js`, `Python ADK`, `PostgreSQL 16 + pgvector`, `Redis 7`, and `vantage-worker`), see [DEPLOYMENT.md](./DEPLOYMENT.md).

| Command | Purpose |
|---|---|
| `npm run typecheck` | Strict TypeScript verification (`tsc --noEmit`) |
| `npm run lint` | ESLint across app, APIs, components, and tests |
| `npm test` | 24 unit, integration, security, Graph RAG & MCP protocol tests |
| `npm run test:engine` | Core deterministic scoring regression suite (`4/4`) |
| `npm run test:eval:phase5` | Full Phases 1–5 6-way evaluation suite |
| `npm run worker:once` | Run a single distributed-locked monitoring worker tick (`--force`) |
| `npm run db:migrate:pg` | Non-destructive SQLite→PostgreSQL+pgvector migration (`--dry-run` supported) |
| `adk_service/.venv/Scripts/python -m pytest -v adk_service/tests` | Python Google ADK orchestrator, callbacks & FastAPI auth suite (`5/5`) |
| `npm audit --audit-level=high` | Dependency vulnerability scan (`0` high/critical vulnerabilities) |
| `npm run build` | Next.js 16 production build (`24` routes) |
| `npm run verify:api` / `npm run verify:browser` | Live HTTP, CSP/auth & Playwright WCAG 2.2 AA verification |

---

## 6. Known Limitations & External Verification Scope

- **Live Gemini Cloud Inference Verification**: Verified locally with server-side `.env.local` (`GEMINI_API_KEY`) across `gemini-embedding-001` (`768`-d MRL vectors), `gemini-3.5-flash-lite` Hybrid RAG & Graph RAG (`100%` verified claim support), live Python Google ADK single-agent & 4-agent workflows (`live_gemini_adk`), MCP stdio (`14` tools), and `$0.01` HTTP `429` budget enforcement. Public GitHub CI runners do not hold `GEMINI_API_KEY` secrets and run deterministic/offline fallback suites at `$0.00` cost. On Gemini Free Tier, bulk re-indexing of all `599` chunks slices `90`/batch and persists partial neural caches (`183` chunks) while transparently disclosing Free-Tier `429` fallback for any uncached tail.
- **Browser Prompt API (Gemini Nano)**: `probeBrowserGeminiNano()` probes `window.LanguageModel` / `window.ai` exclusively inside client browsers; server/headless Node never fabricates Gemini Nano availability.
- **Local Docker vs. CI Docker Compose**: Docker CLI is absent on this Windows workstation, so Docker Compose validation (`docker compose config`, `build`, authenticated Redis/Postgres health checks, Web↔ADK requests, worker health, and container restart persistence) is executed on GitHub Actions Linux (`verify-docker-compose`).
- **License**: No OSS `LICENSE` file has been committed yet pending explicit repository owner approval.

---

## 7. Portfolio Documentation Index

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System architecture across ingestion, storage, Redis locks/budgets, Graph RAG, ADK/MCP, hybrid routing & telemetry
- [EVALUATION.md](./EVALUATION.md) — Benchmark methodology, Phases 1–5 measured tables, and adversarial findings
- [SECURITY.md](./SECURITY.md) — Threat model, SSRF, CSP headers, single-operator auth boundary & container hardening
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Docker Compose, PostgreSQL/Redis, backups, credential rotation & production ops
- [CONTRIBUTING.md](./CONTRIBUTING.md) — Coding standards, test requirements & open-source license notice
- [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) — 3-minute engineering walkthrough script
- [ROADMAP.md](./ROADMAP.md) — Phases 1–5 completion status & post-release items
