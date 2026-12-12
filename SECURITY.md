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

### C. Ingestion Endpoint Protection & Rate Limiting
Implemented in `src/lib/security/auth.ts`:
- **`POST /api/ingestion/run`**:
  - In `production` (`NODE_ENV=production`), requires `VANTAGE_INGEST_TOKEN` via `Authorization: Bearer <token>` or `x-vantage-ingest-token` verified with `crypto.timingSafeEqual()`.
  - In local `development` when `VANTAGE_INGEST_TOKEN` is unset, allows loopback-only (`localhost` / `127.0.0.1`) UI triggers and rejects external hosts.
  - Sliding-window rate limit: max 4 ingestion runs per minute per client (`429 Too Many Requests` with `Retry-After`).
- **`POST /api/research`**:
  - Sliding-window rate limit: max 30 queries per minute per client.
  - Input length validated (2–300 chars) and sanitized.

### D. Secret Handling & Structured Logging
Implemented in `src/lib/logging/logger.ts`:
- All server secrets remain strictly server-side (no `NEXT_PUBLIC_*` secret keys).
- `logEvent()` emits structured JSON logs while automatically redacting keys matching `token`, `secret`, `key`, `password`, `authorization`, `cookie`, `database_url`, and inline `Bearer ...` or URL credential strings.

### E. Fault Isolation, Timeouts & Bounded Retries
- `safeFetch()` enforces per-source `AbortSignal.timeout` (10–12s), max 2 exponential-backoff retries, max 5 MB response byte caps, and per-source rate limits.
- `runIngestionPipeline()` isolates each adapter in its own `try/catch`, recording failure counts and latency in `source_health` while keeping previously persisted opportunities and signals intact.

---

## 2. Dependency Security Verification

- **Baseline Audit (`next@16.4.3`)**: `npm audit` identified **9 vulnerabilities** (1 critical in `cross-spawn`, 7 moderate in `next` `<=16.4.4`, 2 moderate in `minimatch` under `@typescript-eslint`).
- **Remediation**: Safely upgraded `next` and `eslint-config-next` to `^16.5.1` and ran `npm audit fix` (without `--force`).
- **Post-Upgrade Audit (`next@16.5.1`)**: `npm audit` reports **0 vulnerabilities** across 368 packages.
