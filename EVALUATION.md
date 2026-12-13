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
- **Verified Live Cloud Inference (`2026-12-13`, local `.env.local` `GEMINI_API_KEY`, `VANTAGE_AI_MAX_DAILY_USD=0.10`)**:
  - **Model Catalog Probe (`GET /v1beta/models`)**: HTTP `200`; confirmed active `gemini-3.5-flash-lite` (`generateContent`) and `gemini-embedding-001` (`embedContent`).
  - **Neural Embeddings (`gemini-embedding-001`, `outputDimensionality: 768`)**: `2`-text batch generated `768`-d L2-normalized vectors (`norm = 1`, `700 ms`); cached vector search in SQLite (`gemini_neural_768`) returned top hit `cosineSimilarity = 0.7792`; `183` chunks persisted in SQLite `embedding_cache` using `90`-item progressive slices (Free Tier `429` rate limit hit transparently disclosed for remaining bulk tail chunks).
  - **Live Gemini Hybrid RAG (`hybrid_rrf`, `gemini-3.5-flash-lite`)**: `evidenceStatus: "grounded"`, `synthesisMode: "gemini_rag"`, `embeddingProvider: "gemini"`, `3/3` verified claims (`100%`), `10` emb + `752` in + `281` out tokens, `$0.00028165` USD, `4383.82 ms`.
  - **Live Gemini Graph RAG (`graph_rag`, `gemini-3.5-flash-lite`)**: `evidenceStatus: "grounded"`, `synthesisMode: "gemini_rag"`, `embeddingProvider: "gemini"`, `2/2` verified claims (`100%`), `11` emb + `755` in + `245` out tokens, `$0.00026053` USD, `9491.74 ms`.
  - **Live Python Google ADK Single-Agent (`adk_single_agent`)**: `executionOrigin: "live_gemini_adk"`, `provider: "google_adk_gemini"`, `model: "gemini-3.5-flash-lite"`, `3,313` in + `559` out tokens, `$0.00083235` USD, `5699.24 ms`, `1` MCP tool call, `0` errors.
  - **Live Python Google ADK Multi-Agent (`adk_multi_agent`)**: `executionOrigin: "live_gemini_adk"`, `provider: "google_adk_gemini"`, `model: "gemini-3.5-flash-lite"`, `67,952` in + `3,064` out tokens, `$0.01203120` USD, `23437.16 ms`, `4` specialized agents, `5` MCP tool calls, `0` errors.
  - **Spend Cap Enforcement**: `$0.01` daily limit rejected single `$0.02` reservation (`allowed: false`) and returned HTTP `429` (`Daily cloud AI spend cap reached ($0.01 USD).`) on `requireLiveModel: true`.
- **Remaining Infrastructure Scope Boundaries**:
  1. Live PostgreSQL (`pgvector/pgvector:pg16`), authenticated Redis (`redis:7-alpine`), and multi-container Docker Compose execution run on GitHub Actions Linux CI (`verify-postgres-redis` & `verify-docker-compose` without `GEMINI_API_KEY`) because Docker Engine is unavailable on the local Windows workstation; live `gemini-embedding-001` `768`-d vector retrieval was verified end-to-end against local SQLite (`SqliteIntelligenceStore`), whereas live `pgvector` neural queries alongside a real `GEMINI_API_KEY` require running Docker Compose with `.env.local` in a Docker-enabled host.
  2. Public CI runners do not store funded `GEMINI_API_KEY` secrets, so automated CI continues to validate deterministic/offline + Postgres/Redis/Docker wiring while live cloud inference was verified manually against `.env.local`.
