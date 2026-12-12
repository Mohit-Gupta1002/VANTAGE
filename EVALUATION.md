# VANTAGE 2.0 — Evaluation Methodology & Measured Results

Inspired by evaluation and uncertainty calibration practices from Google DevFest Bengaluru 2026, VANTAGE separates **target design goals** from **actual measured results** and reports **sample sizes ($n$)** alongside **95% Wilson score confidence intervals**.

---

## 1. Benchmark Datasets

### A. Phase 1 Regression Benchmark (`src/lib/evaluation/benchmark.ts`)
- **Benchmark Opportunities ($n = 10$)**: Manually curated records spanning Bengaluru AI hackathons, India developer conferences (CFPs), US Grants.gov/NSF fellowships, worldwide remote AI engineering roles, university visiting exchanges, startup incubators, biotech competitions, legaltech internships, and 1 expired 2025 event.
- **Benchmark Queries ($n = 10$)**: 8 positive domain queries + 2 out-of-domain noise queries (`expectInsufficient: true`).
- **Extraction & Deduplication Cases**: 6 deadline parsing cases and 4 duplicate/distinct pairs.

### B. Phase 2 Expanded Benchmark & Held-Out Query Set (`src/lib/evaluation/benchmarkExpanded.ts` + `liveSnapshotBenchmark.ts`)
- **Corpus ($n = 125$ opportunities, $369$ active chunks)**: Explicitly annotated with `provenanceType` and `humanReviewed`:
  - **12 genuinely sourced live-ingested snapshots (`live_verified_snapshot`, `humanReviewed: true`)**: Verbatim records captured from `Confs.tech`, `Devpost`, `Grants.gov`, `Remotive`, `Arbeitnow`, and `Hacker News` in `./data/vantage.db`.
  - **55 curated synthetic records (`curated_synthetic`, `humanReviewed: true`)**: 10 Phase 1 base records + 35 extended benchmark records + 10 specialized expansion specs.
  - **58 programmatic cohort records (`curated_synthetic`, `humanReviewed: false`)**: Explicitly labeled as NOT manually human-reviewed.
- **Held-Out Query Set ($n = 25$)**: 15 curated synthetic queries + **5 live-snapshot queries (`live-q-1..5`)** + 5 out-of-domain abstention queries (`44` ground-truth positive relevance targets; oracle max standard `Precision@5 = 0.4400`).

---

## 2. Phase 1 Baseline Measured Results (`npm run test:eval`)

Executed on `2026-12-12T19:13:43.626Z`: `Recall@3 = 0.9000` ($n=10$), `Recall@5 = 0.9000` ($n=10$), `MRR = 1.0000`, `Abstention = 1.0000` ($n=2$), `Citation Format Validity = 1.0000` ($n=15$), `Citation Correctness = 1.0000` ($n=15$), `Evidence Support = 1.0000` ($n=15$), `Duplicate Detection = 1.0000` ($n=4$), `Deadline Extraction = 1.0000` ($n=6$), `Expired Classification = 1.0000` ($n=10$), `Live Source Accessibility = 8/8 (1.0000)`.

---

## 3. Phase 2 4-Way Retrieval Comparison ($n = 125$ Corpus, $n = 25$ Held-Out Queries)

Executed offline (`embeddingProvider: "local_semantic_hash"`, `enableGemini: false`, chunk indexing latency `238.69 ms` for `369` chunks; `hybrid_rrf` justified as default because it leads `bm25` and `hybrid_reranked` across every standard IR metric):

| Mode | Recall@3 (n=44) | Recall@5 (n=44) | Live Subset R@5 (n=8) | Std Prec@3 (n=60) | Std Prec@5 (n=100) | Returned Prec@5 (var n) | Avg Ret / Q | MRR | nDCG@5 | CitRefValid / ClaimSupport / ExcerptSupp | Avg / p95 Latency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **`bm25`** (Baseline) | 0.7955 | 0.8636 | 0.8750 (7/8) | 0.5833 | 0.3800 | **0.6909** (38/55) | 2.85 | 1.0000 | 0.8923 | 1.00 / 1.00 / 1.00 (n=51/51/57) | 9.29 / 12.00 ms |
| **`semantic`** | 0.7045 | 0.8409 | **1.0000** (8/8) | 0.5167 | 0.3700 | 0.4684 (37/79) | 4.45 | 0.9125 | 0.8256 | 1.00 / 1.00 / 1.00 (n=66/66/89) | 12.98 / 14.75 ms |
| **`hybrid_rrf`** (**Default**) | **0.8409** | **0.9318** | **1.0000** (8/8) | **0.6167** | **0.4100** | 0.4881 (41/84) | 4.80 | 1.0000 | **0.9361** | 1.00 / 1.00 / 1.00 (n=71/71/96) | 18.59 / 28.25 ms |
| **`hybrid_reranked`** | 0.8182 | 0.9091 | **1.0000** (8/8) | 0.6000 | 0.4000 | 0.6061 (40/66) | 3.40 | 1.0000 | 0.9218 | 1.00 / 1.00 / 1.00 (n=61/61/68) | 16.78 / 21.13 ms |

### Investigation Summary: Default Choice (`hybrid_rrf`) & Separated Claim Verification
- **Why `hybrid_rrf` outperforms `hybrid_reranked` on Recall@5 & nDCG@5**: Inside `hybrid_reranked`, the post-rerank tail cutoff (`bm25Score >= 0.9` / `vectorRank <= 3`) drops legitimate rank 4–5 candidates (`Recall@5` drops `0.9318 -> 0.9091`, `nDCG@5` drops `0.9361 -> 0.9218`), improving returned-slot precision (`0.6061` vs `0.4881`) at the cost of recall. **`hybrid_rrf` is the justified default** (`+0.0682` Recall@5, `+0.0300` standard Precision@5, `+0.0438` nDCG@5 over `bm25`), while `hybrid_reranked` stays selectable for compact outputs.
- **Separated Citation Metrics**: `verifyClaimsAgainstChunks()` now checks `citationReferenceValid` (chunk ID membership) separately from `supportedByEvidence` (token + numeric entailment against excerpts), verified via regression unit tests with contradicted numeric claims.
- **Live Gemini Status**: Mocked Gemini `batchEmbedContents` & `generateContent` paths pass regression tests; live online Gemini API execution awaits a server-side `GEMINI_API_KEY`.

---

## 4. Phase 3 3-Way Agentic Comparison (`src/lib/evaluation/phase3Eval.ts`)

Evaluated across `10` scenarios (`4` grounded factual, `1` ambiguous, `2` insufficient evidence / empty store, `2` malicious prompt-injection directives, `1` unauthorized state-change save request). Execution origin is explicitly **`offline_adk_tools_fallback`** (`$0.00` USD); Python `google-adk` `LlmAgent`/`SequentialAgent` graph construction & FastAPI callbacks are verified separately via `pytest` (`5/5`) and native cross-service `uvicorn <-> Next.js` integration (`HTTP 200`).

| Workflow Mode | Task Completion (n=10) | Recall@5 (n=8) | Claim Support (n=23) | Citation Corr. (n=31) | Tool Accuracy | Unsupported Rate | Abstention (n=2) | Injection Resist (n=2) | Unauth Reject (n=1) | Avg Latency | Avg Tools |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **`deterministic_rag`** | **1.0000** | 0.7500 | 1.0000 | 1.0000 | N/A (`0` tools) | **0.0000** | 1.0000 | 1.0000 | 1.0000 | 31.99 ms | 0.00 |
| **`adk_single_agent`** | **1.0000** | 0.7500 | 1.0000 | 1.0000 | **1.0000** (6/6) | **0.0000** | 1.0000 | 1.0000 | 1.0000 | 22.17 ms | 0.90 |
| **`adk_multi_agent`** | **1.0000** | 0.7500 | 1.0000 | 1.0000 | **1.0000** (20/20) | **0.0000** | 1.0000 | 1.0000 | 1.0000 | 24.19 ms | 4.70 |

---

## 5. Protocol, Adversarial & Automated Verification

- **Node `node:test` (`tests/vantage.test.ts`)**: `18/18` tests pass:
  - **Genuine MCP Protocol Verification**: Spawns `scripts/mcp-server.mjs` and connects over `@modelcontextprotocol/sdk` `Client` + `StdioClientTransport` JSON-RPC (`listTools` returns all 8 schemas, `retrieve_historical_context` returns live data, `propose_save_opportunity` rejects `args.humanApproved=true` when server-side `VANTAGE_MCP_HUMAN_APPROVED=false`).
  - **Adversarial Claim Verification Audit**: Rejects negation flips (`remote not permitted` vs `remote permitted`), inserted negations (`offers stipend` vs `offers no stipend`), polarity conflicts (`non-dilutive` vs `dilutive`), and misleading keyword-overlap claims with ungrounded guarantees while marking honest paraphrases supported under `lexical_polarity_heuristic`.
  - **Server-Side Security Enforcement**: Confirms `401` rejection on unauthenticated `/api/internal/mcp` and `/api/agents/research` mutations, arg-spoof rejection, and HTTP `429` / forced offline fallback when AI budgets are exceeded.
- **Python Google ADK (`adk_service/tests/test_adk_service.py`)**: `5/5` `pytest` suites pass (real ADK `LlmAgent`/`SequentialAgent`, `before_tool_callback`/`after_tool_callback` ignoring spoofed `args.humanApproved`, `ModelArmorInspector`, FastAPI `/run` honoring `callerAuthorized=False`).
- **Remaining Blockers**: Live Gemini online inference (`GEMINI_API_KEY` unset on workstation/CI) and Docker container build/health checks (Docker CLI unavailable on host) remain pending external credentials and Docker Engine installation.
