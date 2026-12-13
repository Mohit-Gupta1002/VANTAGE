# VANTAGE 2.0 — Security & Privacy Threat Model (Release Candidate)

## 1. Authentication, Operator Identity & Authorization Boundary

- **Server-Derived Operator Boundary (`src/lib/security/auth.ts`)**:
  - Private & state-changing endpoints (`/api/profile`, `/api/my-opportunities`, `/api/my-opportunities/[id]`, `/api/memory`, `/api/history`, `/api/scheduler`, `/api/metrics`, `/api/internal/mcp`, `/api/agents/research`, `/api/ingestion/run`) require fail-closed workstation authorization (`VANTAGE_ADMIN_TOKEN` / `VANTAGE_INGEST_TOKEN` via timing-safe header check or `v2` HMAC-SHA256 `HttpOnly` `SameSite=Lax` cookie `vantage_session`).
  - `resolveServerOperatorIdentity()` derives `userId` and `workspaceId` strictly from the authenticated server operator scope (`VANTAGE_OPERATOR_ID` / `VANTAGE_WORKSPACE_ID` or signed session cookie). **Caller-supplied `x-vantage-user` / `x-vantage-workspace` mismatch headers are explicitly rejected with HTTP `403`**. VANTAGE enforces a **single-operator workstation boundary** cleanly rather than claiming unauthenticated header-based multi-tenancy.
  - Auth failures increment `authFailuresTotal` in operational telemetry (`/api/metrics`).

## 2. Web Security Headers, CSP & Injection Defense

- **HTTP Security Headers (`next.config.ts`)**: Every route serves `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin`, suppressed `X-Powered-By`, and `Content-Security-Policy` restricting `connect-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, and `base-uri 'self'`.
- **Untrusted External Data & Prompt Injection (`src/lib/security/sanitize.ts`)**: Strips `<script>`, `<style>`, HTML tags, control chars, and LLM injection markers (`<|im_start|>`, `ignore previous instructions`) on ingestion and user inputs before retrieval or graph extraction.
- **SSRF & DNS Rebinding (`src/lib/security/network.ts`)**: `safeFetch()` restricts ingestion exclusively to `https:` allowlisted domains, blocks loopback/RFC1918/CGNAT/link-local `169.254.169.254` IP ranges via pre-request `dns.lookup()`, and re-validates manual redirects (`<= 2` hops).

## 3. Atomic AI Spend Caps, ADK/MCP Guardrails & Consent

- **Atomic Redis Lua Cost & Rate Caps (`src/lib/security/budget.ts`)**:
  - `reserveAiExecutionBudget()` uses an atomic single-roundtrip Redis Lua script (and atomic in-memory reservation fallback) to enforce `VANTAGE_AI_MAX_HOURLY_REQUESTS` (`60`) and `VANTAGE_AI_MAX_DAILY_USD` (`$1.00 USD`) across `CachedEmbeddingService`, `synthesizeGroundedClaims`, `/api/research`, `/api/agents/research`, and `orchestrator.ts` — eliminating concurrent TOCTOU races and reconciling refunds on completion/failure via `reconcileAiExecutionBudget()`.
- **ADK & MCP Least Privilege (`adk_service/guardrails.py`, `src/lib/mcp/tools.ts`)**:
  - Exposes 13 strictly read-only Zod-validated tools (`run_sql`, arbitrary filesystem, and arbitrary shell/network tools forbidden).
  - Mutating `propose_save_opportunity` checks server-verified `ctx.humanApproved` / `VANTAGE_MCP_HUMAN_APPROVED` (`409 blocked_approval` / `403 blocked_unauthorized`); caller/LLM arg spoofing is ignored.
  - External worker alerts require explicit `externalAlertsOptIn: true` and strict daily caps (`externalMaxPerDay`). VANTAGE **never** submits applications or unsolicited external messages automatically.
  - Investigated **Google Cloud Model Armor** (`VANTAGE_MODEL_ARMOR_ENDPOINT` optional integration contract) alongside local `ModelArmorInspector` deterministic screening so no paid GCP provisioning is required offline.

## 4. Database Integrity, Container Hardening & Supply Chain Scanning

- **SQL & Vector Isolation**: 100% parameterized `pg` / `node:sqlite` queries, ACID transactions, non-destructive 11-table `migrateSqliteToPostgres` with ID + SHA-256 content checksum verification, self-loop `CHECK` constraint on `kg_edges`, and separate `embedding_hash_256` (`256`-d) vs `embedding_neural_768` (`768`-d) vector columns.
- **Container & Compose Isolation (`docker-compose.yml`)**: `postgres` (`pgvector:pg16`) and `redis` (`redis:7-alpine`, password env + authenticated `REDISCLI_AUTH` ping healthcheck) bind zero host ports inside `vantage-internal: internal: true`; non-root `node` / `vantage` users with `cap_drop: [ALL]` and `no-new-privileges:true`; secret keys excluded via `.dockerignore` and `.gitignore`.
- **Supply Chain & CI Gates (`.github/workflows/ci.yml`)**: Blocking `npm audit --audit-level=high` (`0` vulnerabilities), TypeScript, ESLint, Python `pytest`, live `pgvector`+`Redis` service tests, and full Docker Compose container build/restart checks.
