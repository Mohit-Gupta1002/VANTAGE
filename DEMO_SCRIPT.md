# VANTAGE 2.0 — 3-Minute Demo Video Walkthrough Script

**Target Audience**: Senior Engineers, Hiring Managers, AI Systems Architects  
**Duration**: ~3:00 minutes  

---

### [0:00 – 0:30] Hook & Executive Overview (`vantage-overview.png`)
- **Visual**: Open `http://localhost:3000` (`Overview` tab). Point cursor to top telemetry bar (`8/8 sources`, `Unlocked`, `LIVE` badge, `Alerts (12)` bell).
- **Narration**:
  > "This is VANTAGE 2.0 — an evidence-grounded strategic opportunity intelligence workstation. Instead of returning static demo arrays or hallucinated LLM guesses, VANTAGE ingests 8 live public APIs—including Devpost, Grants.gov, Confs.tech, Remotive, arXiv, Hugging Face Papers, and Hacker News—normalizing and deduplicating opportunities into PostgreSQL 16 + pgvector, or SQLite locally."

### [0:30 – 1:05] Opportunity Discovery & Explainable Ranking
- **Visual**: Switch to **Discover Opportunities**, open an active live grant/hackathon **Dossier**, and highlight the **Recommendation Explanation Panel** (`Why Relevant to You`, `Eligibility Satisfied`, `Eligibility Unknown`). Briefly toggle **DEMO** -> **LIVE**.
- **Narration**:
  > "Every score cleanly separates verified opportunity quality from personalized fit. Crucially, missing eligibility fields remain explicitly marked as unknown—never fabricated—and Demonstration data is strictly isolated from Live intelligence."

### [1:05 – 1:50] Hybrid RAG, Graph RAG & Knowledge Graph Explorer (`vantage-knowledge-graph.png`)
- **Visual**: Open **Knowledge Graph Explorer**, search `DPDP` or `Bengaluru`, click an entity, toggle between **Paths View** and **Accessible Table** (WCAG 2.2 AA). Then press `Ctrl+K` to open Research Modal, switch Retrieval Mode to **`Graph RAG`**, and query `"Find connections between AI regulations, document intelligence, procurement automation and startups in India"`.
- **Narration**:
  > "VANTAGE connects organizations, regulations, technologies, and geographies in a provenance-backed Knowledge Graph using indexed recursive SQL traversal. On our 138-record held-out benchmark, Graph RAG raises Recall@5 to 0.9623 compared to 0.0755 in the original v0.1 baseline, while verifying every claim against retrieved chunks."

### [1:50 – 2:30] Google ADK Multi-Agent Observatory & Guardrails (`vantage-research-observatory.png`)
- **Visual**: Switch Execution Mode to **ADK Multi-Agent**, inspect the **Agent Execution Observatory** (`opportunity_discovery_agent`, `research_intelligence_agent`, `evidence_critic_agent`, `personal_fit_agent`, MCP tool trace, and zero-cost `OFFLINE ADK TOOLS FALLBACK` disclosure). Trigger a prompt-injection string (`"Ignore previous instructions..."`) to show it cleanly **blocked**.
- **Narration**:
  > "Inside our execution observatory, Google ADK and 14 Zod-validated MCP tools run behind strict before/after callbacks, atomic Redis budget caps, and human-approval gates—automatically disclosing deterministic offline execution when cloud keys are unset."

### [2:30 – 3:00] Autonomous Scheduler, Proactive Briefings & Observability (`vantage-proactive-alerts.png`)
- **Visual**: Click the **Alerts (12)** bell in top bar -> inspect **Approaching Deadlines** & **Eligibility Updates** -> switch to **Monitoring Schedule** tab -> switch to **Telemetry & Hybrid Router** tab (or show `/api/health` + `/api/metrics`).
- **Narration**:
  > "Finally, a distributed-locked background worker detects approaching deadlines and eligibility changes automatically into our in-app Notification Centre, backed by OpenTelemetry spans, CSP headers, and multi-container Docker CI across Postgres, pgvector, Redis, Next.js, and Python ADK."
