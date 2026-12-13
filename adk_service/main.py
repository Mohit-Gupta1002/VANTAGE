"""FastAPI microservice exposing VANTAGE's Google ADK Orchestrator & Health endpoints."""

from __future__ import annotations

import hmac
import os
from pathlib import Path
from typing import Literal, Optional


def _load_local_env_defaults() -> None:
    """Safely hydrate unset process vars from .env.local / .env when running locally."""
    repo_root = Path(__file__).resolve().parent.parent
    for fname in (".env.local", ".env"):
        fpath = repo_root / fname
        if not fpath.is_file():
            continue
        try:
            for raw in fpath.read_text(encoding="utf-8").splitlines():
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                key = key.strip()
                val = val.strip().strip('"').strip("'")
                if key and val and "replace_with_" not in val and "your_" not in val:
                    os.environ.setdefault(key, val)
        except OSError:
            pass


_load_local_env_defaults()

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from pydantic import BaseModel, Field

from .agents import ADK_DEFAULT_MODEL, run_vantage_adk_workflow
from .guardrails import redact_secrets


def _configured_service_token() -> str:
    return (
        os.getenv("VANTAGE_ADMIN_TOKEN", "").strip()
        or os.getenv("VANTAGE_INGEST_TOKEN", "").strip()
    )


def verify_service_auth(
    request: Request,
    authorization: Optional[str] = Header(default=None),
    x_vantage_token: Optional[str] = Header(default=None),
) -> bool:
    configured = _configured_service_token()
    bearer = (
        authorization[7:].strip()
        if authorization and authorization.lower().startswith("bearer ")
        else ""
    )
    candidate = (x_vantage_token or bearer or "").strip()

    if configured:
        if not candidate or not hmac.compare_digest(candidate, configured):
            raise HTTPException(status_code=401, detail="Invalid or missing ADK service token")
        return True

    env_mode = os.getenv("NODE_ENV", "development").lower()
    if env_mode == "production":
        raise HTTPException(
            status_code=401,
            detail="ADK service locked in production unless VANTAGE_ADMIN_TOKEN is configured",
        )

    client_host = (request.client.host if request.client else "") or ""
    if client_host not in ("127.0.0.1", "::1", "localhost", "testclient"):
        raise HTTPException(status_code=401, detail="Non-local request rejected without token")
    return True


class AdkRunRequest(BaseModel):
    objective: str = Field(..., min_length=2, max_length=400)
    mode: Literal["adk_single_agent", "adk_multi_agent"] = "adk_multi_agent"
    domain: str = "All"
    geography: str = ""
    callerAuthorized: bool = False
    humanApproved: bool = False
    requestSaveId: Optional[str] = None
    allowLiveLlm: bool = True


app = FastAPI(title="VANTAGE ADK Orchestrator Service", version="0.3.0")


@app.get("/health")
async def health() -> dict:
    gemini_configured = bool(
        os.getenv("GEMINI_API_KEY", "").strip()
        and "your_" not in os.getenv("GEMINI_API_KEY", "")
    )
    return {
        "status": "ok",
        "service": "vantage-adk",
        "version": "0.3.0",
        "model": ADK_DEFAULT_MODEL,
        "geminiConfigured": gemini_configured,
    }


@app.get("/agents")
async def list_agents(_auth: bool = Depends(verify_service_auth)) -> dict:
    return {
        "workflows": ["adk_single_agent", "adk_multi_agent"],
        "agents": [
            {"name": "vantage_orchestrator", "type": "SequentialAgent"},
            {"name": "opportunity_discovery_agent", "type": "LlmAgent"},
            {"name": "research_intelligence_agent", "type": "LlmAgent"},
            {"name": "evidence_critic_agent", "type": "LlmAgent"},
            {"name": "personal_fit_agent", "type": "LlmAgent"},
            {"name": "vantage_single_agent", "type": "LlmAgent"},
        ],
    }


@app.post("/run")
async def run_agent_workflow(
    payload: AdkRunRequest,
    authorized: bool = Depends(verify_service_auth),
) -> dict:
    try:
        return await run_vantage_adk_workflow(
            objective=payload.objective,
            mode=payload.mode,
            domain=payload.domain,
            geography=payload.geography,
            authorized=bool(authorized and payload.callerAuthorized),
            human_approved=bool(authorized and payload.callerAuthorized and payload.humanApproved),
            request_save_id=payload.requestSaveId,
            allow_live_llm=payload.allowLiveLlm,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"ADK orchestration error: {redact_secrets(str(exc))}",
        ) from exc
