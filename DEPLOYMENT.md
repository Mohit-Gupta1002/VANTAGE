# VANTAGE 2.0 — Deployment & Operations Runbook

This guide documents reproducible local, containerized Docker Compose, database migration, backup/recovery, and credential rotation procedures for VANTAGE 2.0.

---

## 1. Docker Compose Multi-Service Stack (Recommended Production Topology)

VANTAGE runs 5 isolated services inside `docker-compose.yml`:
- `postgres` (`pgvector/pgvector:pg16`, private `vantage-internal` network, persistent `vantage_pgdata`)
- `redis` (`redis:7-alpine` with mandatory `REDIS_PASSWORD` + authenticated `REDISCLI_AUTH` ping check, `vantage-internal`)
- `vantage-adk` (Python 3.11 Google ADK FastAPI orchestrator, `read_only: true`, zero host ports, `vantage-internal` + `vantage-egress`)
- `vantage-worker` (Autonomous distributed-locked scheduled ingestion worker running `scripts/worker.mjs`, `vantage-internal` + `vantage-egress`)
- `vantage-web` (Next.js 16 production server bound strictly to `127.0.0.1:3000`, `vantage-edge` + `vantage-internal`)

### Required Environment Variables (Zero Default Tokens Permitted)
```bash
export POSTGRES_USER="vantage"
export POSTGRES_PASSWORD="<generate-32-byte-random-secret>"
export POSTGRES_DB="vantage"
export REDIS_PASSWORD="<generate-32-byte-random-secret>"
export VANTAGE_ADMIN_TOKEN="<generate-32-byte-random-secret>"
export VANTAGE_INGEST_TOKEN="<generate-32-byte-random-secret>"
export VANTAGE_SESSION_SECRET="<generate-32-byte-random-hmac-secret>"
# Optional live Gemini models (omit for $0.00 deterministic offline fallback):
export GEMINI_API_KEY=""
export VANTAGE_SCHEDULER_ENABLED="false"
```

### Launch & Health Verification
```bash
docker compose config --quiet
docker compose build
docker compose up -d
# Readiness probe (checks Postgres + Redis + Web):
curl -sf http://127.0.0.1:3000/api/health
```
> **CI Validation**: GitHub Actions job `verify-docker-compose` executes `docker compose config`, `build`, authenticated Redis `ping`, worker health check, Web↔ADK RPC, and `docker compose restart vantage-web` database persistence tests on `ubuntu-latest`. Local Windows hosts without Docker Engine installed should install Docker Desktop (WSL2) before executing compose locally.

---

## 2. Database Migration, Backup & Recovery

### Non-Destructive SQLite → PostgreSQL + pgvector Migration
```bash
npm run db:migrate:pg -- --sqlite ./data/vantage.db --dry-run
npm run db:migrate:pg -- --sqlite ./data/vantage.db
```
Migrates all 11 tables (`opportunities`, `signals`, `document_chunks`, `embedding_cache`, `saved_opportunities`, `user_profiles`, `agent_memory`, `user_feedback`, `research_history`, `agent_sessions`, `kg_entities`, `kg_edges`) with post-copy ID & SHA-256 content checksum verification while preserving pre-existing PostgreSQL user records.

### PostgreSQL Backup & Restore
```bash
# Backup compressed dump inside private compose mesh:
docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > vantage_backup_$(date +%F).dump

# Restore backup:
cat vantage_backup_2026-12-13.dump | docker compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists
```

---

## 3. Credential Rotation Procedure

1. Rotate `VANTAGE_ADMIN_TOKEN`, `VANTAGE_INGEST_TOKEN`, and `VANTAGE_SESSION_SECRET` simultaneously across environment secrets and restart `vantage-web` + `vantage-adk`.
2. Rotating `VANTAGE_SESSION_SECRET` immediately invalidates all prior `vantage_session` HMAC cookies cleanly (`401`) until operators re-unlock via `POST /api/auth/session`.
3. Rotate `POSTGRES_PASSWORD` / `REDIS_PASSWORD` during maintenance windows after updating `DATABASE_URL` / `REDIS_URL`.
