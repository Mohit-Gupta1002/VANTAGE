# VANTAGE 2.0 — Security & Reliability Architecture

## 1. Threat Model & Implemented Controls

### A. Server-Side Request Forgery (SSRF) & Unsafe Redirects (`src/lib/security/network.ts`)
- **Protocol & Host Enforcement**: Only `https:` to approved hosts in `SOURCE_REGISTRY` is allowed.
- **Private & Metadata IP Blocking + DNS Rebinding Check**: Rejects loopback, RFC1918, `169.254.169.254`, CGNAT, and IPv6 ULA targets pre-fetch via `dns.lookup(host, { all: true })` and across manual redirect hops (`<= 2`).

### B. Untrusted Content & Prompt-Injection Defense (`src/lib/security/sanitize.ts`)
- Strips HTML/script blocks, ASCII control chars, and LLM injection markers (`<|im_start|>`, `<|system|>`, `[INST]`, `ignore previous instructions`) from all ingested external metadata, user memory inputs, and Knowledge Graph entity strings.

### C. Workstation Authentication & User/Workspace Isolation (`src/lib/security/auth.ts`)
- **Private & Mutating Endpoints**: `/api/profile`, `/api/my-opportunities`, `/api/my-opportunities/[id]`, `/api/memory`, `/api/history`, `/api/opportunities/discover`, `/api/opportunities/[id]`, `/api/opportunities/[id]/evaluate`, `/api/internal/mcp`, and `/api/agents/research` require fail-closed authorization (`verifyWorkstationAuthorization()`): Bearer/header secret (`crypto.timingSafeEqual`) or HMAC-SHA256 `HttpOnly` cookie (`vantage_session`).
- **Tenant & Workspace Memory Isolation (`src/lib/memory/agentMemoryStore.ts`)**: All `working`, `episodic`, `semantic` memory records, research histories, and consent policies are scoped by `(userId, workspaceId)`. Unauthenticated requests cannot read or mutate `/api/memory` or `/api/history`, and MCP tools `retrieve_agent_memory` and `get_previous_research` enforce strict authorization checks.
- **Ingestion & Rate Limits**: `POST /api/ingestion/run` requires `VANTAGE_INGEST_TOKEN` (timing-safe, max 4/min). `POST /api/research` limits at 30/min per client.

### D. PostgreSQL, pgvector & Redis Data Security
- **Parameterized Queries & Constraints (`src/lib/storage/postgresStore.ts`)**: 100% parameterized `pg` queries (`$1..$N`), transactional upserts/migrations, explicit self-loop prevention (`CHECK (source_entity_id <> target_entity_id)`), and zero dynamic SQL string interpolation of user inputs or IDs.
- **Embedding Space Isolation (`src/lib/storage/pgvector.ts`)**: Deterministic feature-hashing vectors (`vector_hash_256 vector(256)`) and live neural Gemini embeddings (`vector_neural_768 vector(768)`) are persisted in separate typed columns and queried independently so untrusted fallback vectors never contaminate neural spaces.
- **Redis Caching & Atomic Spend Budgets (`src/lib/cache/redisCache.ts`, `src/lib/security/budget.ts`)**:
  - Cache entries are partitioned: public query/source caches never store private user profiles or memory slices; user sessions are keyed cleanly by session/user hash.
  - Distributed AI budget accounting (`checkAiExecutionBudget` + `recordAiUsage`) uses atomic Redis `INCR` / `INCRBYFLOAT` with TTL fallback to local filesystem counters, capping hourly calls and daily spend (`$1.00 USD`).

### E. ADK, MCP & Container Network Hardening (`adk_service/` + `docker-compose.yml`)
- **Tool Allowlists & Guardrails**: Exposes 13 read-only MCP/ADK tools + `propose_save_opportunity` requiring verified server context (`ctx.humanApproved` / `VANTAGE_MCP_HUMAN_APPROVED`), preventing caller argument spoofing. Arbitrary SQL (`run_sql`), shell, and unrestricted network tools are explicitly forbidden.
- **Container Network Segmentation (`docker-compose.yml`)**:
  - `postgres` (`pgvector/pgvector:pg16`) and `redis` (`redis:7-alpine`) operate exclusively on `vantage-internal` (`internal: true`) with zero published host ports and mandatory non-default `POSTGRES_PASSWORD` / `REDIS_PASSWORD` (`:?`).
  - `vantage-adk` runs non-root (`USER vantage`), read-only filesystem, `cap_drop: [ALL]`, no host ports, connected to `vantage-internal` + `vantage-egress` (resolving Phase 3's internal-only network blocker for outbound Gemini API calls without exposing the ADK container to inbound traffic).
  - Secret logging redaction (`src/lib/logging/logger.ts`, `adk_service/guardrails.py`) automatically masks tokens, passwords, `DATABASE_URL`, `REDIS_URL`, cookies, and `GEMINI_API_KEY`.

---

## 2. Dependency Security Verification

- `npm audit --audit-level=high`: **0 vulnerabilities** (`next@^16.5.1`, `pg@^8`, `ioredis@^5`, `@modelcontextprotocol/sdk`).
- `.github/workflows/ci.yml` executes blocking `npm audit --audit-level=high` on every PR and push with zero `|| true` suppression.
