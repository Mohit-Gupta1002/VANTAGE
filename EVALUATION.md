# VANTAGE 2.0 — Evaluation Methodology & Measured Results

Inspired by evaluation and uncertainty calibration practices from Google DevFest Bengaluru 2026, VANTAGE separates **target design goals** from **actual measured results** and reports **sample sizes ($n$)** alongside **95% Wilson score confidence intervals**.

---

## 1. Benchmark Dataset (`src/lib/evaluation/benchmark.ts`)

- **Benchmark Opportunities ($n = 10$)**: Manually curated realistic records spanning Bengaluru AI hackathons, India developer conferences (CFPs), US Grants.gov/NSF fellowships, worldwide remote AI engineering roles, university visiting exchanges, startup incubators, biotech competitions, legaltech internships, and 1 expired 2025 event.
- **Benchmark Queries ($n = 10$)**: 8 positive domain queries with ground-truth relevant/irrelevant IDs + 2 out-of-domain noise queries (`expectInsufficient: true`) testing false-positive abstention.
- **Extraction & Deduplication Cases**: 6 deadline parsing cases (ISO, US `MM/DD/YYYY`, human range, `"Rolling"`, `"TBD"`, `null`) and 4 duplicate/distinct pairs (including UTM query-string variants and title+organization matches).

---

## 2. Actual Measured Results (`npm run test:eval`)

Executed on `2026-12-12T13:13:59.376Z` against `SqliteIntelligenceStore(":memory:")`:

| Metric | Measured Value | 95% Wilson CI | Sample Size ($n$) | Target Threshold |
|---|---|---|---|---|
| **Retrieval Recall@3** | **0.9000** | [0.5958, 0.9821] | 10 | >= 0.80 |
| **Retrieval Recall@5** | **0.9000** | [0.5958, 0.9821] | 10 | >= 0.85 |
| **Mean Reciprocal Rank (MRR)** | **1.0000** | — | 8 positive queries | >= 0.75 |
| **False-Positive Abstention Accuracy** | **1.0000** | [0.3424, 1.0000] | 2 noise queries | 1.00 |
| **Source Citation Validity Rate** | **1.0000** | [0.7961, 1.0000] | 15 citations | 1.00 |
| **Duplicate Detection Accuracy** | **1.0000** | [0.5101, 1.0000] | 4 pairs | >= 0.90 |
| **Deadline Extraction Accuracy** | **1.0000** | [0.6097, 1.0000] | 6 cases | >= 0.90 |
| **Eligibility Non-Fabrication Rate** | **1.0000** | [0.3424, 1.0000] | 2 empty-eligibility cases | 1.00 |
| **Expired Classification Accuracy** | **1.0000** | [0.7225, 1.0000] | 10 records | 1.00 |
| **Average Query Latency** | **1.8 ms** | — | 10 queries | <= 50 ms |

> [!NOTE]
> Under Phase 1 multi-term precision filtering (`BM25Ranker` requiring >=2 matched content terms on multi-word queries to eliminate false positives), 1 multi-domain query (`q-4`: `"visiting student research internship exchange"`) retrieved 1 of 2 expected relevant items (`bm-visiting-exchange`, omitting `bm-legaltech-audit` which only matched `internship`), yielding `Recall@5 = 0.90` while eliminating incidental false positives across all remaining queries. Sample sizes in Phase 1 are intentionally compact ($n = 2$ to $15$); expanding to $n \ge 100$ manually audited live records is planned for Phase 2 alongside semantic/hybrid retrieval evaluation.

---

## 3. Live Source Ingestion Verification

Measured live execution via `runIngestionPipeline()` on `2026-12-12`:
- **Sources Attempted / Succeeded**: 8 / 8 (100% success rate)
- **Total Wall-Clock Duration**: 2,837 ms (bounded 3-worker concurrency)
- **Records Persisted**: 119 unique opportunities + 29–30 live signals across repeated syncs; duplicates across runs cleanly suppressed (`154` duplicates skipped on immediate re-sync).

| Source ID | Fetched | Persisted | Latency |
|---|---|---|---|
| `confs_tech` | 54 | 51 opportunities (3 in-batch dups skipped) | 216 ms |
| `remotive_jobs` | 7 | 7 opportunities | 62 ms |
| `arbeitnow_jobs` | 15 | 15 opportunities | 255 ms |
| `arxiv_ai` | 10 | 10 signals | 54 ms |
| `devpost_hackathons` | 20 | 20 opportunities | 761 ms |
| `hf_daily_papers` | 10 | 10 signals | 370 ms |
| `grants_gov` | 19 | 19 opportunities | 1,485 ms |
| `hn_opportunities` | 17 | 7 opportunities, 9 signals (1 dup skipped) | 2,027 ms |

### Outstanding Verification Limitations
- **Interactive Browser Automation**: Automated Chrome DevTools MCP verification was blocked in this environment (`DevToolsActivePort` absent at `C:\Users\new\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`) and Playwright is not installed locally. Functional UI/API verification was completed via `next build` SSR checks, live HTTP endpoint verification (`scripts/verify-api.mjs`), and direct `POST /api/research` / `/api/dashboard` / `/api/opportunities/discover` calls against the running server.

---

## 4. Automated Regression Coverage (`tests/vantage.test.ts`)

All 8 `node:test` suites verify:
1. Scoring formula weights (`25/20/15/15/15/10`) and insufficient-evidence threshold (`< 40` or `0` sources).
2. Prompt-injection directive filtering and SSRF/protocol/host-allowlist blocking.
3. Rejection of malformed inputs/URLs and non-fabrication of missing deadlines (`"Rolling"`/`"TBD"` -> `null`) and missing eligibility (`[]`).
4. Cross-restart SQLite persistence, expired record tracking, and cross-run duplicate suppression.
5. Atomic JSON store writes and source-failure isolation (cached items preserved when a source throws HTTP 503).
6. BM25 grounded retrieval vs. honest `insufficient` abstention on out-of-domain queries.
7. Personalized ranking explanation fields (`eligibilitySatisfied`, `eligibilityUnknown`, `whyNow`, `nextAction`).
8. End-to-end benchmark evaluation suite thresholds.
