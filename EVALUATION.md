# VANTAGE 2.0 — Evaluation Methodology & Measured Results

Inspired by evaluation and uncertainty calibration practices from Google DevFest Bengaluru 2026, VANTAGE separates **target design goals** from **actual measured results** and reports **sample sizes ($n$)** alongside **95% Wilson score confidence intervals**.

---

## 1. Benchmark Datasets

### A. Phase 1 Regression Benchmark (`src/lib/evaluation/benchmark.ts`)
- **Benchmark Opportunities ($n = 10$)**: Manually curated records spanning Bengaluru AI hackathons, India developer conferences (CFPs), US Grants.gov/NSF fellowships, worldwide remote AI engineering roles, university visiting exchanges, startup incubators, biotech competitions, legaltech internships, and 1 expired 2025 event.
- **Benchmark Queries ($n = 10$)**: 8 positive domain queries + 2 out-of-domain noise queries (`expectInsufficient: true`).
- **Extraction & Deduplication Cases**: 6 deadline parsing cases and 4 duplicate/distinct pairs.

### B. Phase 2 Expanded Benchmark & Held-Out Query Set (`src/lib/evaluation/benchmarkExpanded.ts`)
- **Audited Corpus ($n = 113$ opportunities, $333$ active chunks)**: Manually authored and programmatically expanded domain-audited opportunity dataset (`10` Phase 1 base records + `35` hand-authored domain records + `10` specialized expansion specs + `58` structured multi-city cohort items, including `2` expired controls leaving `111` active opportunities * 3 sections = `333` chunks) across AI/ML internships, Indian & US deep-tech grants, visiting undergraduate fellowships, hackathons, developer CFPs, biotech/climate programs, and legaltech tracks.
- **Held-Out Query Set ($n = 20$)**: Separate from Phase 1 queries — **15 multi-domain positive queries** (`36` ground-truth relevant items total, avg `2.4` per query; all positive targets drawn from extended records unseen in Phase 1 queries) plus **5 out-of-domain abstention queries** (`expectInsufficient: true`). Zero threshold tuning was performed after splitting standard Precision@K vs returned-slot Precision.

---

## 2. Phase 1 Baseline Measured Results (`npm run test:eval`)

Executed via `node --import ./scripts/ts-node-register.mjs scripts/evaluate.mjs --live-check` on `2026-12-12T17:27:47.630Z` against `SqliteIntelligenceStore(":memory:")`:

| Metric | Measured Value | 95% Wilson CI | Sample Size ($n$) | Target Threshold |
|---|---|---|---|---|
| **Retrieval Recall@3** | **0.9000** | [0.5958, 0.9821] | 10 | >= 0.80 |
| **Retrieval Recall@5** | **0.9000** | [0.5958, 0.9821] | 10 | >= 0.85 |
| **Mean Reciprocal Rank (MRR)** | **1.0000** | — | 8 positive queries | >= 0.75 |
| **False-Positive Abstention Accuracy** | **1.0000** | [0.3424, 1.0000] | 2 noise queries | 1.00 |
| **Citation Format Validity Rate** | **1.0000** | [0.7412, 1.0000] | 11 citations | 1.00 |
| **Citation Correctness Rate** | **1.0000** | [0.7412, 1.0000] | 11 citations | 1.00 |
| **Evidence Support Rate** | **1.0000** | [0.7412, 1.0000] | 11 excerpts | 1.00 |
| **Live Source Accessibility (`HEAD/GET`)** | **1.0000** | [0.6756, 1.0000] | 8 sampled URLs | >= 0.85 |
| **Duplicate Detection Accuracy** | **1.0000** | [0.5101, 1.0000] | 4 pairs | >= 0.90 |
| **Deadline Extraction Accuracy** | **1.0000** | [0.6097, 1.0000] | 6 cases | >= 0.90 |
| **Eligibility Non-Fabrication Rate** | **1.0000** | [0.3424, 1.0000] | 2 empty-eligibility cases | 1.00 |
| **Expired Classification Accuracy** | **1.0000** | [0.7225, 1.0000] | 10 records | 1.00 |
| **Average Query Latency** | **5.0 ms** | — | 10 queries | <= 50 ms |

---

## 3. Phase 2 4-Way Retrieval Comparison ($n = 113$ Corpus, $n = 20$ Held-Out Queries)

Executed offline (`embeddingProvider: "local_semantic_hash"`, `enableGemini: false`, initial chunk indexing latency: `278.86 ms` for `333` chunks; oracle max standard `Precision@5 = 0.4800` because only `36` relevant items exist across `15 * 5 = 75` fixed top-5 slots):

| Mode | Recall@3 (n=36) | Recall@5 (n=36) | Std Precision@3 (n=45) | Std Precision@5 (n=75) | Returned Prec@5 (variable n) | Avg Returned / Query | MRR | nDCG@5 | Abstention (n=5) | Citation Format / Correct / Support | Avg / p95 Latency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **`bm25`** (Baseline) | **0.7778** [0.6191, 0.8828] | **0.8611** [0.7134, 0.9392] | **0.6222** [0.4763, 0.7489] | **0.4133** [0.3088, 0.5263] | **0.6889** (31/45) | 3.13 | **1.0000** | **0.8815** | **1.0000** | 1.00 / 1.00 / 1.00 (n=47/47/88) | 9.83 / 22.29 ms |
| **`semantic`** | **0.6667** [0.5033, 0.7979] | **0.8056** [0.6497, 0.9025] | **0.5333** [0.3908, 0.6707] | **0.3867** [0.2846, 0.4998] | **0.5000** (29/58) | 4.27 | **0.8833** | **0.7791** | **1.0000** | 1.00 / 1.00 / 1.00 (n=64/64/113) | 15.57 / 23.94 ms |
| **`hybrid_rrf`** | **0.8333** [0.6811, 0.9213] | **0.9167** [0.7817, 0.9713] | **0.6667** [0.5207, 0.7864] | **0.4400** [0.3333, 0.5525] | **0.5238** (33/63) | 4.73 | **1.0000** | **0.9264** | **1.0000** | 1.00 / 1.00 / 1.00 (n=71/71/125) | 19.28 / 30.34 ms |
| **`hybrid_reranked`** (Default) | **0.8056** [0.6497, 0.9025] | **0.8889** [0.7468, 0.9559] | **0.6444** [0.4984, 0.7678] | **0.4267** [0.3210, 0.5395] | **0.6154** (32/52) | 3.60 | **1.0000** | **0.9073** | **1.0000** | 1.00 / 1.00 / 1.00 (n=54/54/101) | 15.49 / 22.39 ms |

### Precision-Recall & Standard vs. Returned-Slot Metric Analysis
1. **Standard Precision@K (`hitsInTopK / K`) vs. Returned-Slot Precision (`hitsInTopK / min(K, returned)`)**:
   - Under **standard Precision@5** (fixed denominator `15 * 5 = 75`), **`hybrid_rrf` (`0.4400`, 33/75) and `hybrid_reranked` (`0.4267`, 32/75) both outperform `bm25` (`0.4133`, 31/75)** because hybrid fusion retrieves more genuine relevant documents (`33` and `32` vs `31`).
   - Under **truncated precision over returned results only**, `bm25` shows `0.6889` (`31/45`) vs `hybrid_reranked` `0.6154` (`32/52`) strictly because `bm25` stops emitting once exact lexical tokens are exhausted (`3.13` returned/query), whereas `hybrid_reranked` returns slightly broader candidates (`3.60` returned/query) with tail pruning (`1` extra relevant item plus `6` extra non-target items).
   - **Oracle ceiling context**: Because each positive query has `2` to `4` audited relevant records (`36` total), standard `Precision@5` has a mathematical ceiling of `36 / 75 = 0.4800`.
2. **Real vs. Deterministic Offline Components**:
   - Measured benchmark values above were executed offline with `vantage-local-semantic-hash-v1` (256-dim deterministic feature-hashing vectors, `$0.00` USD) and deterministic `extractive_fallback` claims because `GEMINI_API_KEY` is unset in the CI/local shell. Live `GeminiEmbeddingProvider` (`text-embedding-004`) and `gemini-2.5-flash` grounded synthesis paths activate automatically when `GEMINI_API_KEY` is provided on the server.
3. **Abstention Noise Control**:
   - Vector similarity floor `minVectorSimilarity = 0.38` + single-retriever tail pruning keep `abstentionAccuracy = 1.0000` (`5/5`) across all 4 modes. Users can select `bm25`, `semantic`, `hybrid_rrf`, or `hybrid_reranked` directly in the UI modal or `POST /api/research`.

---

## 4. Browser & End-to-End Verification

Interactive UI verification is automated in `scripts/verify-browser.mjs` using Playwright + Microsoft Edge (`159.0.4402.55`):
- **Desktop (`1440×900`) & Mobile (`390×844`)**: Zero horizontal overflow, zero console errors, zero page errors, zero 5xx responses.
- **Core Workflows**: `LIVE` / `DEMO` toggle, Discovery & Explanation Panel (`whyRelevant`, `eligibilitySatisfied`, `eligibilityUnknown`), Intelligence Feed + Source Health, keyboard `Ctrl+K` shortcut, all 5 interactive Research queries, Research Evidence Panel + Grounded Claims + Execution Trace (`hybrid_reranked` -> `bm25` mode switching), and mobile drawer toggle.

---

## 5. Automated Regression Coverage (`tests/vantage.test.ts`)

All 12 `node:test` suites pass (`12/12`):
1. Scoring formula weights and insufficient-evidence threshold.
2. Prompt-injection neutralization and SSRF/protocol/host-allowlist blocking.
3. Rejection of malformed inputs/URLs and non-fabrication of missing deadlines/eligibility.
4. Cross-restart SQLite persistence, expired record tracking, and cross-run duplicate suppression.
5. Atomic JSON store writes and source-failure isolation.
6. BM25 grounded retrieval vs. honest `insufficient` abstention.
7. Personalized ranking explanation fields.
8. Phase 1 benchmark evaluation suite thresholds (format validity, citation correctness, evidence support).
9. Auth boundary token/session cookie signing and tampering rejection.
10. Phase 2 RAG metadata-aware chunking, SQLite chunk/embedding cache hit/miss persistence, and hallucinated-chunk citation stripping.
11. Phase 2 hybrid RRF fusion, reranked research trace, and offline extractive fallback / abstention.
12. Phase 2 $n = 113$ corpus 4-way evaluation comparison gates.
