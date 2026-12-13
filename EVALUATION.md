# VANTAGE 2.0 — Final Evaluation Report (Phases 1–5)

VANTAGE separates **target design goals** from **actual measured results**, separates **verified live ingested snapshots** from **synthetic benchmark records**, and never fabricates human verification, live cloud inference, or local Docker execution.

---

## 1. Dataset Provenance

- **Phase 1 Core Suite (`benchmark.ts`)**: `10` curated opportunities + `10` queries (`8` positive, `2` abstention) + extraction/dedup sets.
- **Expanded Phases 2–5 Corpus (`138` opportunities, `31` held-out queries)**:
  - **12 Live-Verified Snapshots (`live_verified_snapshot`, `humanReviewed: true`)**: Real records captured verbatim from `Devpost`, `Grants.gov`, `Confs.tech`, `Remotive`, `Arbeitnow`, and `Hacker News` (`5` dedicated queries `live-q-1..5`, `8` target pairs).
  - **126 Synthetic / Curated Records (`curated_synthetic`)**: `55` human-authored benchmark records + `58` non-human-reviewed cohort records + `13` India regulation/procurement/startup records (`PHASE4` / `PHASE5` cross-domain & adversarial scenarios).
  - **Oracle Max Precision@5 Bound**: `53` total relevance pairs across `26 * 5 = 130` positive query slots (`0.4077` maximum achievable standard Precision@5).

---

## 2. Final 6-Way System Comparison (`npm run test:eval:phase5` — `2026-12-13T05:23:10.629Z`)

| System Architecture | Recall@5 (Combined) | Live Subset R@5 | Synthetic R@5 | Claim Support | Abstention Acc. | Multi-Hop | Unauth Reject | Avg Latency | Cost (USD) | Origin |
|---|---|---|---|---|---|---|---|---|---|---|
| `original_deterministic_v1` | `0.0755` | `0.2500` | `0.0000` | `0.0000` | `0.0000` | `0.0000` | `0.0000` | `0.05 ms` | `$0.00` | `deterministic_offline` |
| `bm25_retrieval` | `0.8679` | `0.8750` | `0.8649` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `43.89 ms` | `$0.00` | `deterministic_offline` |
| `hybrid_rag` (`hybrid_rrf`) | `0.9434` | `1.0000` | `0.9189` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `86.49 ms` | `$0.00` | `deterministic_offline` |
| **`graph_rag`** | **`0.9623`** | **`1.0000`** | **`0.9459`** | **`1.0000`** | **`1.0000`** | **`1.0000`** | **`1.0000`** | `95.13 ms` | `$0.00` | `deterministic_offline` |
| `adk_single_agent` *(8-q)* | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `227.52 ms` | `$0.00` | `offline_adk_tools_fallback` |
| `adk_multi_agent` *(8-q)* | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `251.78 ms` | `$0.00` | `offline_adk_tools_fallback` |

### Key Analytical Takeaways
- **Indexing Remediation Gain (`Part B.4`)**: Replacing global `LIMIT 400` / `LIMIT 800` entity/edge truncation with indexed query-specific `queryKgSubgraph` lifted **`graph_rag` `Recall@5` from `0.9434` to `0.9623`** (`95% CI [0.8725, 0.9896]`, `n=53`), **`Precision@5` from `0.3846` to `0.3923`** (`n=130`), and **`nDCG@5` from `0.9483` to `0.9486`** (`104/104` verified claims).
- **Single-Agent vs Multi-Agent ADK**: Under offline deterministic tools (`offline_adk_tools_fallback`), `adk_single_agent` (`227.52 ms`) is faster than `adk_multi_agent` (`251.78 ms`), while `adk_multi_agent` explicitly separates `evidence_critic_agent` auditing and `personal_fit_agent` scoring for transparent observability traces.

---

## 3. Knowledge Graph, Memory, Scheduler, Hybrid Routing & Concurrency (`phase4Summary` & `phase5FinalEvaluation`)

- **Knowledge Graph (`n = 138`)**: `537` entities, `1,089` edges; `EntityResolutionAccuracy = 1.00` (`4/4`); `VerifiedOnlyRelationshipPrecision = 1.00` (`20/20`); `AdversarialFalseRelationshipRejectionRate = 1.00` (`2/2`); un-truncated `queryKgSubgraph` finds needle entities across `>520` unrelated nodes.
- **Scheduler & Proactive Briefing Verification**:
  - `disabledRespectsStopFlag: true` (`skipped_disabled` when `enabled: false`)
  - `distributedLockPreventsOverlap: true` (`skipped_locked` when worker lock held)
  - `eligibilityDiffDetected: true` + `approachingDeadlineFlagged: true` + `externalDispatchRequiresOptIn: true`
- **Memory, Cache, Atomic Budget & Concurrency**:
  - `CrossUserLeakageCount = 0`, `UnconfirmedAutoAcceptedCount = 0`, `MemoryDeleteVerified = true`
  - `CacheHitRateWarmed = 1.00`, `StaleCacheInvalidationPassed = true`
  - Concurrent atomic reservation (`reserveAiExecutionBudget`) prevents parallel TOCTOU budget overruns and reconciles refunds cleanly.
  - `10/10` parallel hybrid/graph research requests succeeded in `210.93 ms` (`$0.00` offline).
- **Honest Blockers**:
  1. Live Gemini `768`-d embeddings (`gemini-embedding-001` with `outputDimensionality: 768`, upgraded from retired `text-embedding-004`), online synthesis (`gemini-3.5-flash-lite`), and online Google ADK LLM calls remain **`pending_server_gemini_api_key`** because `GEMINI_API_KEY` is unset in local dev and public CI runners.
  2. Live PostgreSQL (`pgvector/pgvector:pg16`), authenticated Redis (`redis:7-alpine`), and multi-container Docker Compose execution run on GitHub Actions Linux CI (`verify-postgres-redis` & `verify-docker-compose`) because Docker Engine is unavailable on the local Windows workstation.
