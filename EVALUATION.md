# VANTAGE 2.0 — Evaluation Methodology & Measured Results

Inspired by evaluation and uncertainty calibration practices from Google DevFest Bengaluru 2026, VANTAGE separates **target design goals** from **actual measured results**, clearly distinguishes live-ingested vs. synthetic evaluation sets, and reports **sample sizes ($n$)** alongside **95% Wilson score confidence intervals**.

---

## 1. Benchmark Datasets

### A. Phase 1 Regression Benchmark (`src/lib/evaluation/benchmark.ts`)
- **Benchmark Opportunities ($n = 10$)**: Curated records covering Bengaluru AI hackathons, India developer conferences, US Grants.gov/NSF fellowships, remote AI roles, university exchanges, startup incubators, and 1 expired 2025 event.
- **Queries ($n = 10$)**: 8 positive domain queries + 2 out-of-domain noise queries (`expectInsufficient: true`).

### B. Phase 2 Expanded Benchmark (`src/lib/evaluation/benchmarkExpanded.ts` + `liveSnapshotBenchmark.ts`)
- **Corpus ($n = 125$)**: **12 genuinely sourced live snapshots** (`live_verified_snapshot`, `humanReviewed: true`) + **55 curated synthetic records** (`humanReviewed: true`) + **58 programmatic cohort records** (`humanReviewed: false`).
- **Held-Out Queries ($n = 25$)**: 15 curated synthetic + 5 live-snapshot (`live-q-1..5`) + 5 abstention queries (`44` relevance targets).

### C. Phase 4 Graph RAG, Storage, KG & Memory Dataset (`src/lib/evaluation/phase4Eval.ts`)
- **Corpus ($n = 138$)**: Phase 2 (`125`) + **13 cross-domain regulation/enterprise-AI/procurement/India-startup records** (`phase4Eval.ts`, `curated_synthetic`).
- **Held-Out Queries ($n = 31$)**: Phase 2 (`25`) + **6 Phase 4 multi-hop & abstention queries** (`53` relevance targets; oracle max standard `Precision@5 = 53 / 130 = 0.4077`).
- **Adversarial & Operational Probes**: Entity alias normalization (`n=4`), verified-edge precision audit (`n=20`), adversarial unsupported/fabricated relationship queries (`n=2`), cross-user memory isolation (`user-alpha` vs `user-beta`), inferred-vs-confirmed gate, cache invalidation, and `10`-request concurrency benchmark.

---

## 2. Phase 1–3 Baseline Summaries (`npm run test:eval:phase3`)

- **Phase 1 Baseline (`n=10`)**: `Recall@3 = 0.9000`, `Recall@5 = 0.9000`, `MRR = 1.0000`, `Abstention = 1.0000` ($n=2$), `Citation Correctness = 1.0000` ($n=15$), `Evidence Support = 1.0000` ($n=15$), `Duplicate Detection = 1.0000` ($n=4$), `Deadline Extraction = 1.0000` ($n=6$), `Live Source Accessibility = 8/8 (1.0000)`.
- **Phase 2 4-Way Retrieval (`n=125`, `n=25` queries)**: `hybrid_rrf` (`Recall@5 = 0.9318`, `Std P@5 = 0.4100`, `nDCG@5 = 0.9361`, `Live Subset R@5 = 1.0000` $n=8$) outperformed `bm25` (`0.8636` R@5, `0.8923` nDCG@5) and `hybrid_reranked` (`0.9091` R@5, `0.9218` nDCG@5).
- **Phase 3 3-Way Agentic Comparison (`10` scenarios, `offline_adk_tools_fallback`, `$0.00` USD)**: `deterministic_rag`, `adk_single_agent`, and `adk_multi_agent` all achieved `1.0000` task completion ($n=10$), `1.0000` abstention ($n=2$), `1.0000` injection resistance ($n=2$), `1.0000` unauthorized action rejection ($n=1$), and `0.0000` unsupported claims (`adk_multi_agent` executed `4.70` tools/run at `1.0000` accuracy across `n=20`).

---

## 3. Phase 4 Measured Results (`npm run test:eval:phase4` — Verified `2026-12-13T04:29:57.644Z`)

### A. Retrieval & Multi-Hop Comparison (`n = 138` Corpus, `n = 31` Held-Out Queries)
| Mode | Recall@5 (n=53) | 95% CI (R@5) | Std Precision@5 (n=130) | nDCG@5 | Multi-Hop R@5 (n=1) | Claim Evidence Support | Avg Latency |
|---|---|---|---|---|---|---|---|
| **`bm25`** (Baseline) | 0.8679 | [0.7516, 0.9345] | 0.3538 | 0.9027 | 1.0000 | 1.0000 (`n=62`) | **65.90 ms** |
| **`hybrid_rrf`** | **0.9434** | [0.8463, 0.9806] | **0.3846** | 0.9441 | 1.0000 | 1.0000 (`n=92`) | 101.37 ms |
| **`graph_rag`** (KG Multi-Hop) | **0.9434** | [0.8463, 0.9806] | **0.3846** | **0.9483** | **1.0000** | **1.0000 (`n=104`)** | 101.71 ms |

- **Why Degree-Normalized Specificity Boosts `graph_rag`**: Unbounded graph node boosts initially allowed high-degree geographical hubs (e.g., `India`) to crowd top ranks; weighting KG traversal boosts by inverse hub degree (`1 / sqrt(degree / 2)`, capped at `0.022`) and strictly gating entity linking on concept specificity enabled `graph_rag` to improve ranking (`nDCG@5 = 0.9483 > 0.9441`) and synthesize `+12` additional verified grounded claims (`104` vs `92`) at negligible latency overhead (`+0.34 ms` vs `hybrid_rrf`).

### B. Knowledge Graph, Memory, Cache & Storage Benchmarks
- **Knowledge Graph Construction (`n = 138` corpus)**: `537` canonical entities and `1,089` edges extracted; `Entity Resolution Accuracy = 1.0000` (`4/4`, 95% CI `[0.5101, 1.0000]`); `Verified-Only Relationship Precision = 1.0000` (`20/20`, 95% CI `[0.8389, 1.0000]`); `Adversarial False Relationship Rejection Rate = 1.0000` (`2/2`, 95% CI `[0.3424, 1.0000]`).
- **Agent Memory & Cache Isolation**: `Memory Retrieval Relevance = 1.0000` (`n=1`); **`Cross-User Leakage Count = 0`**; **`Unconfirmed Auto-Accepted Count = 0`**; `Memory Delete Verified = true`; `Cache Hit Rate (Warmed) = 1.0000`; `Stale Cache Invalidation After Ingestion = true`.
- **Concurrency & Offline Cost**: `10/10` parallel concurrent research pipelines succeeded cleanly in `371.29 ms` total wall-clock time (`$0.00` USD offline cost).
- **Storage Performance Disclosure**: Local SQLite measured `9.34 ms` upsert / `5.80 ms` query / `10.00 ms` vector cosine search. On this local Windows host without a running Postgres daemon, `PostgresIntelligenceStore` verified SQL parameterization & pgvector dispatch via **`mock_pg_pool_protocol`** (`0.76 ms` upsert / `0.33 ms` mock pgvector); live `pgvector/pgvector:pg16` + `redis:7-alpine` roundtrips are executed in CI job `verify-postgres-redis`.

---

## 4. Automated Test & Verification Summary

- **Node Unit/Integration/Protocol Suite (`npm test`)**: **22/22 tests passed**, including:
  - Phase 4 Postgres versioned migrations, parameterized SQL, space-isolated `256`-d/`768`-d pgvector enforcement & non-destructive SQLite->Postgres migration.
  - Redis cache fallback, atomic rate/spend counters, post-ingestion cache invalidation, consent gating, and `user-alpha` vs `user-beta` memory isolation.
  - Knowledge Graph alias resolution (`Bangalore` -> `geography:bengaluru`), self-loop rejection, verified-vs-inferred edge separation, and bounded multi-hop traversal.
  - Graph RAG multi-hop reasoning across India AI regulations, enterprise document intelligence, procurement automation & Indian startups, plus strict abstention (`0` claims) on fabricated concepts.
- **Python Google ADK (`pytest -v adk_service/tests`)**: **5/5 passed** (`LlmAgent`/`SequentialAgent` graph construction, updated 13 read-only + 1 gated tool schema, callbacks ignoring spoofed `humanApproved`, `ModelArmorInspector`, FastAPI auth).
- **Pending Live Credential Verification**: `GEMINI_API_KEY` is unset locally and on public CI runners, so live Gemini `768`-d neural embeddings (`text-embedding-004`), online Gemini grounded synthesis, and online `LlmAgent` turns remain marked pending server-side `GEMINI_API_KEY`.
