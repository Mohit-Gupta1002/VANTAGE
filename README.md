# VANTAGE 2.0 — Live Opportunity Intelligence Platform

VANTAGE is a strategic opportunity intelligence workstation that ingests, normalizes, verifies, persists, ranks, and tracks real-world opportunities (hackathons, grants, fellowships, developer conferences, remote AI/ML roles, and research signals) alongside historical precedents and cross-domain analysis.

---

## 1. Phase 1 Upgrade Highlights (Before vs. After)

| Capability | Before (MVP v0.1) | After (Phase 1 v0.2) |
|---|---|---|
| **Data Sources** | Static hardcoded arrays in `src/lib/data/seed.ts` | **8 verified live public adapters** (`Devpost`, `Grants.gov`, `Confs.tech`, `Remotive`, `Arbeitnow`, `arXiv`, `Hugging Face Daily Papers`, `Hacker News Algolia`) |
| **Persistence** | Ephemeral in-memory `SAVED_OPPORTUNITIES_STORE` array | **SQLite (`node:sqlite` WAL mode)** with atomic JSON fallback (`JsonFileIntelligenceStore`) & clean `IntelligenceStore` interface |
| **Research Engine** | Naive `.includes()` + unrelated top-3 fallback + `isDemo: true` | **Deterministic BM25 lexical ranker**, multi-filter retrieval, traceable source URLs/excerpts, and honest `insufficient` abstention |
| **Scoring & Ranking** | Fixed 6-dimension score + basic skill string match | Independent **Opportunity Quality** (25/20/15/15/15/10) + **Personal Fit** across skills, eligibility (satisfied vs unknown), deadline urgency, geography, capital & Work DNA |
| **Security & Reliability** | Unvalidated `any` payloads, no network guardrails, unprotected routes | SSRF-hardened `safeFetch()` (HTTPS + host allowlist + DNS private-IP check + manual redirect checks), prompt-injection sanitization, token/rate-limited `/api/ingestion/run`, structured redacted JSON logs |
| **Evaluation & CI** | 4 inline mock assertions | Curated benchmark dataset, Wilson 95% CI evaluation suite (`npm run test:eval`), 8 `node:test` regression tests, ESLint clean, GitHub Actions CI |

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
| `npm run test:eval` | Benchmark evaluation harness (Recall@K, MRR, citation validity, dedup, deadlines) |
| `npm run build` | Next.js 16 production build |
| `npm run verify:api` | Live HTTP smoke tests against running server (`VANTAGE_BASE_URL` defaults to `http://localhost:3000`) |

---

## 5. API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/dashboard?mode=auto\|live\|demo` | Strategic briefing, source health summary, top ranked opportunities, signals |
| `GET` | `/api/signals` | Filterable signals (`domain`, `geography`, `signalType`, `minEvidenceQuality`, `freshness`, `mode`, `q`) |
| `POST` | `/api/opportunities/discover` | Filter, BM25-search, and rank opportunities with personal fit & explanation panels |
| `GET` | `/api/opportunities/[id]` | Detailed opportunity dossier enriched with personal fit |
| `POST` | `/api/opportunities/[id]/evaluate` | Re-evaluate opportunity with custom dimension weights or profile |
| `POST` | `/api/research` | Evidence-grounded BM25 research report with traceable URLs & honest `insufficient` abstention |
| `POST` | `/api/intersections` | Cross-domain convergence synthesis enriched by live signals |
| `POST` | `/api/scenarios` | Exploratory multi-horizon scenario matrices (explicitly labeled as non-live models) |
| `GET` / `POST` | `/api/my-opportunities` | Persisted action tracker records |
| `PATCH` | `/api/my-opportunities/[id]` | Update status, progress, notes, and logged experiments |
| `GET` / `PUT` | `/api/profile` | Persisted user Work DNA profile |
| `GET` | `/api/ingestion/status` | Storage statistics, per-source health, and recent ingestion runs |
| `POST` | `/api/ingestion/run` | Trigger live ingestion pipeline (rate-limited; requires `VANTAGE_INGEST_TOKEN` in production) |

---

## 6. Measured Phase 1 Verification & Security Status

- **Dependency Security (`npm audit`)**: `0` vulnerabilities across 368 packages (upgraded to `next@^16.5.1` and `eslint-config-next@^16.5.1`).
- **Live Source Ingestion**: `8 / 8` public adapters verified (`119` unique opportunities + `29–30` live signals persisted in `./data/vantage.db`; `154` duplicates skipped on immediate re-sync).
- **Automated Checks**: `tsc --noEmit` (`0` errors), `eslint` (`0` errors, `0` warnings), `tests/vantage.test.ts` (`8/8` passed), `scripts/test-engine.mjs` (`4/4` passed), `next build` (`14` routes built).
- **Benchmark (`npm run test:eval`)**: `Recall@3 = 0.9000` (95% CI `[0.5958, 0.9821]`, $n=10$), `Recall@5 = 0.9000`, `MRR = 1.0000` ($n=8$), `False-Positive Abstention = 1.0000` ($n=2$), `Citation Validity = 1.0000` ($n=15$), `Duplicate Detection = 1.0000` ($n=4$), `Deadline Extraction = 1.0000` ($n=6$), `Average Query Latency = 1.5 ms`.

---

## 7. Known Limitations (Phase 1)

- **Local File Persistence**: SQLite (`./data/vantage.db`) and atomic JSON fallback run on the local filesystem. Serverless hosts with ephemeral disks (e.g., Vercel serverless functions) will not retain `./data/vantage.db` across cold starts; Phase 4 introduces PostgreSQL / Supabase via the `IntelligenceStore` interface.
- **Lexical Retrieval Baseline**: Phase 1 uses deterministic Okapi BM25 rather than vector embeddings; semantic synonyms without shared tokens require Phase 2 hybrid retrieval.
- **Source Coverage Gaps**: None of the 8 free public adapters natively index Indian government startup grants or dedicated Bengaluru company AI internship boards; queries targeting those niches honestly return `insufficient` or `partial` evidence until dedicated feeds are added.
- **Heuristic Eligibility Parsing**: Source APIs often omit structured eligibility constraints; VANTAGE marks unstated requirements in `eligibilityUnknown` rather than inferring them.
- **Curated Modules**: `HistoricalView`, `FutureScenariosView`, and `IntersectionLabView` domain shifts remain curated/heuristic baselines (with live signal enrichment in `IntersectionLabView`).

---

## 8. Documentation Index

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, data ingestion flow, persistence abstraction, and extension points
- [EVALUATION.md](./EVALUATION.md) — Benchmark design, measured Phase 1 metrics, and confidence intervals
- [SECURITY.md](./SECURITY.md) — Threat model, SSRF controls, prompt-injection neutralization, and endpoint protection
- [ROADMAP.md](./ROADMAP.md) — Phases 2–5 roadmap inspired by DevFest Bengaluru 2026
