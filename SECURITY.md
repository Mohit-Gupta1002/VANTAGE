# VANTAGE 2.0 — Security & Reliability Architecture

## 1. Threat Model & Implemented Controls

### A. Server-Side Request Forgery (SSRF) & Unsafe Redirects
Implemented in `src/lib/security/network.ts` (`safeFetch`) and `src/lib/security/sanitize.ts`:
- **Protocol Enforcement**: Only `https:` is permitted for all outbound ingestion requests (`http:`, `file:`, `javascript:`, `data:` are rejected).
- **Host Allowlist**: Requests are rejected unless the hostname matches an approved entry in `SOURCE_REGISTRY` (`src/lib/ingestion/registry.ts`).
- **Private & Metadata IP Blocking**: `isPrivateOrLoopbackHost()` blocks `localhost`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.169.254` (cloud metadata), CGNAT (`100.64.0.0/10`), and IPv6 loopback/ULA (`::1`, `fe80:`, `fc00::/7`).
- **DNS Rebinding Check**: `dns.lookup(host, { all: true })` validates resolved IP addresses before issuing `fetch()`.
- **Manual Redirect Verification**: `redirect: "manual"` caps hops at 2 and re-runs full host-allowlist and private-IP validation on every `Location` target.

### B. Untrusted External Content & Prompt-Injection Defense
Implemented in `src/lib/security/sanitize.ts`:
- All external titles, descriptions, tags, locations, and quotes pass through `sanitizeExternalText()`.
- Strips `<script>` / `<style>` blocks, HTML tags, and ASCII control characters.
- Neutralizes common LLM prompt-injection delimiters (`<|im_start|>`, `<|system|>`, `[INST]`, `ignore previous instructions`) before storage or future LLM consumption.
- Enforces bounded string lengths and array caps across both ingestion adapters and user-facing `POST`/`PUT`/`PATCH` routes.

### C. Single-User Workstation & Ingestion Authorization
Implemented in `src/lib/security/auth.ts` and `src/app/api/auth/session/route.ts`:
- **Private Data & Mutation Routes** (`/api/profile`, `/api/my-opportunities`, `/api/my-opportunities/[id]`, `/api/opportunities/discover`, `/api/opportunities/[id]`, `/api/opportunities/[id]/evaluate`):
  - Enforced by `verifyWorkstationAuthorization()`.
  - When `VANTAGE_ADMIN_TOKEN` / `VANTAGE_INGEST_TOKEN` is set, or in `NODE_ENV=production` even if unset (fail-closed), requests must supply either `Authorization: Bearer <token>`, `x-vantage-token: <token>` (`crypto.timingSafeEqual`), or an HMAC-SHA256 signed `HttpOnly` `SameSite=Lax` cookie (`vantage_session`) minted via `POST /api/auth/session`.
  - Unauthenticated `GET /api/dashboard` redacts private profile metadata (`profileSummary: null`) while preserving public opportunity intelligence.
  - Local `development` on loopback (`localhost` / `127.0.0.1`) without `VANTAGE_ADMIN_TOKEN` keeps single-user workstation iteration seamless while rejecting non-loopback `Host` headers.
- **`POST /api/ingestion/run`**:
  - Enforced by `verifyIngestAuthorization()` (`VANTAGE_INGEST_TOKEN` or fallback to `VANTAGE_ADMIN_TOKEN`, timing-safe check).
  - Sliding-window rate limit: max 4 ingestion runs per minute per client (`429 Too Many Requests` with `Retry-After`).
- **`POST /api/research` & AI Budget Limits (`src/lib/security/budget.ts`)**:
  - Sliding-window rate limit: max 30 queries per minute per client.
  - Paid Gemini model calls (`text-embedding-004`, `gemini-2.5-flash`) are gated behind `verifyWorkstationAuthorization()` plus hourly request caps (`VANTAGE_AI_MAX_HOURLY_REQUESTS`, default `60`) and daily spend caps (`VANTAGE_AI_MAX_DAILY_USD`, default `$1.00 USD`). Both synthesis (`synthesizer.ts`) and cached embeddings (`CachedEmbeddingService` `allowCloud` + `checkAiExecutionBudget`) enforce budgets server-side; unauthenticated or over-budget callers fail closed when `requireLiveModel: true` (`401`/`429`) or fall back to deterministic offline tools.
- **`POST /api/agents/research` & `/api/internal/mcp`**:
  - Agentic runs enforce objective-level `detectPromptInjection()`, `ModelArmorInspector` screening, read-only tool allowlists (explicitly blocking `run_sql`, `exec_shell`, `read_file`, arbitrary `fetch_url`), loop prevention (`maxDuplicateCalls = 2`), max tool-call caps (`12`), max ADK step limit (`RunConfig(max_llm_calls=10)`), `25s` timeouts, and secret redaction (`redact_secrets`).
  - Human approval gates for `propose_save_opportunity` are enforced **strictly from server-verified context** (`ctx.humanApproved` / `VANTAGE_MCP_HUMAN_APPROVED`); LLM or caller-supplied `args.humanApproved` flags cannot bypass the gate.
  - `adk_service/main.py` intersects service-to-service token verification with `payload.callerAuthorized` so unauthenticated web callers never inherit internal ADK privileges.
  - MCP tool `evaluate_opportunity_fit` rejects unauthenticated callers with HTTP `403` (`blocked_unauthorized`).

### D. Secret Handling, Citation Heuristic & Container Isolation
Implemented in `src/lib/logging/logger.ts`, `src/lib/rag/synthesizer.ts`, and `docker-compose.yml`:
- All server secrets remain strictly server-side (no `NEXT_PUBLIC_*` secret keys).
- `verifyClaimsAgainstChunks()` runs `lexical_polarity_heuristic`: separates `citationReferenceValid` (chunk ID existence) from `supportedByEvidence` (≥60% lexical token overlap, numeric fact match, clause-scoped negation check, and mutually exclusive polarity conflict detection). It explicitly labels itself as a deterministic heuristic, **not** formal semantic NLI entailment.
- `docker-compose.yml` requires explicit `VANTAGE_ADMIN_TOKEN`, `VANTAGE_INGEST_TOKEN`, and `VANTAGE_SESSION_SECRET` (`:?` interpolation with zero default tokens), binds web ingress to `127.0.0.1:3000`, isolates `vantage-adk` on an `internal: true` bridge network without host port mapping, sets `read_only: true` + `cap_drop: [ALL]` + `no-new-privileges:true`, and runs non-root container users (`USER node`, `USER vantage`).
- `logEvent()` emits structured JSON logs while automatically redacting keys matching `token`, `secret`, `key`, `password`, `authorization`, `cookie`, `gemini_api_key`, `database_url`, and inline `Bearer ...` strings.

### E. Fault Isolation, Timeouts & Bounded Retries
- `safeFetch()` enforces per-source `AbortSignal.timeout` (10–12s), max 2 exponential-backoff retries, max 5 MB response byte caps, and per-source rate limits.
- `runIngestionPipeline()` isolates each adapter in its own `try/catch`, recording failure counts and latency in `source_health` while keeping previously persisted opportunities and signals intact.

---

## 2. Dependency Security Verification

- **Baseline Audit (`next@16.4.3`)**: `npm audit` identified **9 vulnerabilities** (1 critical in `cross-spawn`, 7 moderate in `next` `<=16.4.4`, 2 moderate in `minimatch` under `@typescript-eslint`).
- **Remediation**: Upgraded `next` and `eslint-config-next` to `^16.5.1` and removed the unconditional `|| true` from CI `npm audit --audit-level=high` in `.github/workflows/ci.yml` so high/critical vulnerabilities fail CI builds.
- **Post-Upgrade Audit (`next@16.5.1`)**: `npm audit --audit-level=high` reports **0 vulnerabilities**.
