# Contributing to VANTAGE 2.0

Thank you for contributing to **VANTAGE 2.0**. All pull requests must satisfy deterministic verification, security, and evidence-grounding standards before review.

## 1. Local Setup

```bash
git clone https://github.com/Mohit-Gupta1002/VANTAGE.git
cd VANTAGE
npm install
cp .env.example .env.local
```

Optional Python Google ADK orchestrator setup:
```bash
python -m venv adk_service/.venv
adk_service/.venv/Scripts/pip install -r adk_service/requirements.txt   # Linux/macOS: adk_service/.venv/bin/pip
```

## 2. Mandatory Pre-PR Verification Gates

Before pushing changes, run every quality gate locally:
```bash
npm run typecheck
npm run lint
npm test
npm run test:engine
npm run test:eval:phase5
npm audit --audit-level=high
npm run build
```
If modifying `adk_service/`, also run:
```bash
pytest -v adk_service/tests
```

## 3. Core Engineering Standards

- **Zero Fabricated Intelligence**: Never invent opportunities, deadlines, eligibility rules, citations, or human labels. Unknown fields remain `null` or `[]`.
- **Server-Derived Authorization**: Never trust identity-spoofing headers (`x-vantage-user`); derive operator boundaries cleanly from verified auth tokens/sessions.
- **Strict Network & Prompt Guardrails**: Route every external source fetch through `safeFetch()` + `SOURCE_REGISTRY` allowlists and sanitize all external text before RAG/KG indexing.
- **No Tracked Secrets or Runtime State**: Never commit `.env*` secrets, `*.db`, `*.sqlite`, or temporary benchmark outputs.

## 4. Open-Source License Status

> **Notice**: No open-source `LICENSE` file is committed yet. Adoption of an MIT (or owner-selected) `LICENSE` is pending explicit approval from the repository owner (`Mohit-Gupta1002`).
