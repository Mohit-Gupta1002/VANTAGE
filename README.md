# VANTAGE 2.0 — Live Opportunity Intelligence Platform

VANTAGE is a strategic opportunity intelligence workstation that ingests, normalizes, verifies, persists, ranks, and tracks real-world opportunities (hackathons, grants, fellowships, developer conferences, remote AI/ML roles, and research signals) alongside historical precedents and cross-domain analysis.

---

## 1. Upgrade Highlights (v0.1 → v0.2 Phases 1 & 2)

| Capability | Before (MVP v0.1) | After (v0.2 Phases 1 & 2) |
|---|---|---|
| **Data Sources** | Static hardcoded arrays in `src/lib/data/seed.ts` | **8 verified live public adapters** (`Devpost`, `Grants.gov`, `Confs.tech`, `Remotive`, `Arbeitnow`, `arXiv`, `Hugging Face Daily Papers`, `Hacker News Algolia`) |
| **Persistence & Index** | Ephemeral in-memory `SAVED_OPPORTUNITIES_STORE` array | **SQLite (`node:sqlite` WAL)** persisting opportunities, signals, health, runs, `document_chunks`, and `embedding_cache` (+ atomic JSON fallback) |
| **Research Engine & RAG** | Naive `.includes()` + unrelated top-3 fallback + `isDemo: true` | **Hybrid RAG (`bm25`, `semantic`, `hybrid_rrf`, `hybrid_reranked`)**, metadata-aware chunking, cached embeddings (`Gemini` or local deterministic fallback), grounded claim verification, execution traces, and `insufficient` abstention |
| **Scoring & Ranking** | Fixed 6-dimension score + basic skill string match | Independent **Opportunity Quality** (25/20/15/15/15/10) + **Personal Fit** across skills, eligibility (satisfied vs unknown), deadline urgency, geography, capital & Work DNA |
| **Security & Auth** | Unvalidated `any` payloads, no network guardrails, unprotected routes | Single-user fail-closed auth boundary (`/api/auth/session`, timing-safe token & HMAC cookie), SSRF-hardened `safeFetch()`, prompt-injection sanitization, strict CI `npm audit --audit-level=high` |
| **Evaluation & UI** | 4 inline mock assertions | **113-record 4-way benchmark** (`npm run test:eval`), **12 `node:test` suites**, Playwright browser/mobile QA (`npm run verify:browser`), and **Research Evidence Panel** |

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
| `npm run build` | Next.js 16 production build |
| `npm run verify:api` | Live HTTP & auth boundary smoke tests (`VANTAGE_BASE_URL` defaults to `http://localhost:3000`) |
| `npm run verify:browser` | End-to-end Playwright UI, Research Evidence Panel, keyboard & responsive checks |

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
| `POST` | `/api/research` | Hybrid RAG (`bm25 \| semantic \| hybrid_rrf \| hybrid_reranked`) report, claim citations & execution trace |
| `POST` | `/api/intersections` | Cross-domain convergence synthesis enriched by live signals |
| `POST` | `/api/scenarios` | Exploratory multi-horizon scenario matrices (explicitly labeled as non-live models) |
| `GET` / `POST` | `/api/my-opportunities` | Persisted action tracker records |
| `PATCH` | `/api/my-opportunities/[id]` | Update status, progress, notes, and logged experiments |
| `GET` / `PUT` | `/api/profile` | Persisted user Work DNA profile |
| `GET` | `/api/ingestion/status` | Storage statistics, per-source health, and recent ingestion runs |
| `POST` | `/api/ingestion/run` | Trigger live ingestion pipeline (rate-limited; requires `VANTAGE_INGEST_TOKEN` in production) |

---

## 6. Measured Phase 2 Verification & Security Status

- **Dependency Security (`npm audit --audit-level=high`)**: `0` vulnerabilities; CI security gate runs without `|| true`.
- **Live Source Ingestion & Indexing**: `8 / 8` public adapters verified; ingested live records automatically chunked & indexed (`518` live chunks persisted in `./data/vantage.db`).
- **Automated Checks**: `tsc --noEmit` (`0` errors), `eslint` (`0` errors, `0` warnings), `tests/vantage.test.ts` (`12/12` passed), `scripts/test-engine.mjs` (`4/4` passed), `next build` (`15` routes built), `verify:api` & Playwright `verify:browser` passed.
- **Phase 2 4-Way Benchmark ($n=113$ Corpus, $n=20$ Held-Out Queries)**: Under offline `local_semantic_hash` fallback (`$0.00`), `hybrid_rrf` achieved highest `Recall@5 = 0.9167` (`+0.0556` over `bm25`), standard `Precision@5 = 0.4400` (`+0.0267`), and `nDCG@5 = 0.9264`; `hybrid_reranked` (default) achieved `Recall@5 = 0.8889` (`+0.0278`), standard `Precision@5 = 0.4267` (`+0.0134` vs `0.4133` in `bm25`), returned-slot `PrecisionOverReturned@5 = 0.6154` (vs `0.6889` sparse `bm25`), `nDCG@5 = 0.9073` (`+0.0258`), `Abstention = 1.0000` ($n=5$), and `Citation Support = 1.0000` ($n=101$). See [EVALUATION.md](./EVALUATION.md) for oracle ceiling analysis and full confidence intervals.

---

## 7. Known Limitations

- **Local File Persistence**: SQLite (`./data/vantage.db`) and atomic JSON fallback run on the local filesystem. Serverless hosts with ephemeral disks will not retain `./data/vantage.db` across cold starts; Phase 4 introduces PostgreSQL / Supabase via `IntelligenceStore`.
- **Offline Semantic Hash vs Cloud Neural Embeddings**: When `GEMINI_API_KEY` is unset, vector search uses deterministic local semantic feature hashing (`vantage-local-semantic-hash-v1`) and synthesis uses extractive claim quoting (both explicitly disclosed in `executionTrace.fallbackDisclosure`). Dense semantic recall of distant paraphrases improves further when `GEMINI_API_KEY` is supplied.
- **Precision vs. Recall Trade-Off**: `bm25` retains higher truncated precision over returned slots (`0.6889` across `45` emitted items vs `0.6154` across `52` in `hybrid_reranked`) by stopping earlier when lexical tokens are absent, whereas `hybrid_reranked` achieves higher standard `Precision@5` (`0.4267` vs `0.4133`), `Recall@5` (`0.8889` vs `0.8611`), and `nDCG@5` (`0.9073` vs `0.8815`). Users can switch retrieval modes per query.
- **Curated Modules**: `HistoricalView`, `FutureScenariosView`, and `IntersectionLabView` baseline syntheses remain curated/heuristic (with live signal enrichment in `IntersectionLabView`).

---

## 8. Documentation Index

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, data ingestion flow, persistence abstraction, and extension points
- [EVALUATION.md](./EVALUATION.md) — Benchmark design, measured Phase 1 metrics, and confidence intervals
- [SECURITY.md](./SECURITY.md) — Threat model, SSRF controls, prompt-injection neutralization, and endpoint protection
- [ROADMAP.md](./ROADMAP.md) — Phases 2–5 roadmap inspired by DevFest Bengaluru 2026
