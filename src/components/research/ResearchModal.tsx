"use client";

import { useEffect, useState } from "react";
import type {
  AgentExecutionMode,
  AgentObservatoryReport,
  ResearchHistoryEntry,
  ResearchReport,
  RetrievalMode,
} from "@/types";
import { DOMAINS_LIST } from "@/lib/data/domains";
import { DataOriginBadge, DeadlineBadge } from "../shared/FreshnessBadge";
import {
  Search,
  Sparkles,
  ExternalLink,
  X,
  Layers,
  History,
  AlertTriangle,
  Loader2,
  CheckCircle2,
  Activity,
  FileText,
  ChevronDown,
  ChevronUp,
  Info,
  Bot,
  ShieldCheck,
  Terminal,
  Network,
} from "lucide-react";

interface ResearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialQuery?: string;
}

const RETRIEVAL_MODE_LABELS: Record<RetrievalMode, string> = {
  graph_rag: "Graph RAG",
  hybrid_reranked: "Hybrid + Reranked",
  hybrid_rrf: "Hybrid (RRF)",
  semantic: "Semantic Vector",
  bm25: "Lexical BM25",
};

export function ResearchModal({ isOpen, onClose, initialQuery = "" }: ResearchModalProps) {
  const [query, setQuery] = useState(initialQuery);
  const [domain, setDomain] = useState<string>("All");
  const [geography, setGeography] = useState<string>("All");
  const [retrievalMode, setRetrievalMode] = useState<RetrievalMode>("hybrid_rrf");
  const [executionMode, setExecutionMode] = useState<AgentExecutionMode>("deterministic_rag");
  const [showTrace, setShowTrace] = useState(true);
  const [showObservatory, setShowObservatory] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<ResearchReport | null>(null);
  const [observatory, setObservatory] = useState<AgentObservatoryReport | null>(null);
  const [recentHistory, setRecentHistory] = useState<ResearchHistoryEntry[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    fetch("/api/history")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { history?: ResearchHistoryEntry[] } | null) => {
        if (d?.history) setRecentHistory(d.history.slice(0, 4));
      })
      .catch(() => {});
  }, [isOpen, report]);

  if (!isOpen) return null;

  const executeQuery = async (opts?: { humanApproved?: boolean; requestSaveId?: string }) => {
    if (!query.trim()) return;

    setIsLoading(true);
    setErrorMsg(null);
    try {
      if (executionMode === "deterministic_rag") {
        setObservatory(null);
        const res = await fetch("/api/research", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: query.trim(),
            domain,
            geography: geography === "All" ? undefined : geography,
            retrievalMode,
            deepSynthesize: true,
          }),
        });
        const data = (await res.json()) as { report?: ResearchReport; error?: string };
        if (!res.ok) {
          setErrorMsg(data.error ?? "Research query failed");
          return;
        }
        if (data.report) {
          setReport(data.report);
        }
      } else {
        const res = await fetch("/api/agents/research", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            objective: query.trim(),
            mode: executionMode,
            domain,
            geography: geography === "All" ? undefined : geography,
            retrievalMode,
            humanApproved: Boolean(opts?.humanApproved),
            requestSaveId: opts?.requestSaveId,
          }),
        });
        const data = (await res.json()) as {
          observatory?: AgentObservatoryReport;
          report?: ResearchReport;
          error?: string;
        };
        if (!res.ok) {
          setErrorMsg(data.error ?? "Agentic research failed");
          return;
        }
        if (data.observatory) {
          setObservatory(data.observatory);
          setReport(data.observatory.researchReport);
        } else if (data.report) {
          setReport(data.report);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error executing research query");
    } finally {
      setIsLoading(false);
    }
  };

  const handleRunResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeQuery();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-3xl max-h-[90vh] bg-[#0c1017] border border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="p-5 border-b border-slate-800 bg-[#0e141f] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base font-bold text-white">VANTAGE Evidence-Grounded Research Engine</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Query Input */}
        <form onSubmit={handleRunResearch} className="p-5 border-b border-slate-800 bg-[#090d14] space-y-3">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Query live opportunities, grants, fellowships, AI research..."
                className="w-full pl-9 pr-4 py-2 bg-[#0c1017] border border-slate-700 rounded-lg text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                autoFocus
              />
            </div>

            <select
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              className="bg-[#0c1017] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="All">All Domains</option>
              {DOMAINS_LIST.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <select
              value={geography}
              onChange={(e) => setGeography(e.target.value)}
              aria-label="Geography Filter"
              className="bg-[#0c1017] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="All">All Geographies</option>
              <option value="India">India / Bengaluru</option>
              <option value="Global">Global / Remote</option>
              <option value="United States">United States</option>
            </select>

            <select
              value={retrievalMode}
              onChange={(e) => setRetrievalMode(e.target.value as RetrievalMode)}
              aria-label="Retrieval Mode"
              className="bg-[#0c1017] border border-slate-700 rounded-lg px-3 py-2 text-xs text-cyan-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="hybrid_rrf">Hybrid (RRF)</option>
              <option value="graph_rag">Graph RAG (Multi-Hop)</option>
              <option value="hybrid_reranked">Hybrid + Reranked</option>
              <option value="semantic">Semantic Vector</option>
              <option value="bm25">Lexical BM25</option>
            </select>

            <select
              value={executionMode}
              onChange={(e) => setExecutionMode(e.target.value as AgentExecutionMode)}
              aria-label="Execution Mode"
              className="bg-[#0c1017] border border-indigo-700/60 rounded-lg px-3 py-2 text-xs text-indigo-200 focus:outline-none focus:border-indigo-400"
            >
              <option value="deterministic_rag">Deterministic RAG</option>
              <option value="adk_single_agent">ADK Single Agent</option>
              <option value="adk_multi_agent">ADK Multi-Agent</option>
            </select>

            <button
              type="submit"
              disabled={isLoading || query.trim().length < 2}
              className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-black text-xs font-bold transition flex items-center gap-1.5 shrink-0"
            >
              {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Search & Rank"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
            <span>Examples:</span>
            <button type="button" onClick={() => setQuery("AI hackathon")} className="text-cyan-400 hover:underline">
              AI hackathon
            </button>
            <span>•</span>
            <button type="button" onClick={() => setQuery("NSF fellowship grant")} className="text-cyan-400 hover:underline">
              NSF fellowship grant
            </button>
            <span>•</span>
            <button type="button" onClick={() => setQuery("remote python AI")} className="text-cyan-400 hover:underline">
              remote python AI
            </button>
            {recentHistory.length > 0 && (
              <>
                <span className="text-slate-600">|</span>
                <span className="text-slate-400">History:</span>
                {recentHistory.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => setQuery(h.objective)}
                    className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300 hover:border-cyan-500/40 truncate max-w-[160px]"
                  >
                    {h.objective}
                  </button>
                ))}
              </>
            )}
          </div>
        </form>

        {/* Report Output Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-xs sm:text-sm leading-relaxed flex-1">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-16 text-center space-y-3">
              <Loader2 className="w-8 h-8 text-cyan-400 animate-spin mx-auto" />
              <p className="text-xs text-slate-400">
                Executing {RETRIEVAL_MODE_LABELS[retrievalMode]} retrieval and grounded claim verification...
              </p>
            </div>
          ) : report ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-semibold uppercase text-cyan-400 px-2 py-0.5 rounded bg-cyan-950/60 border border-cyan-800/40">
                      {report.domain}
                    </span>
                    <DataOriginBadge freshness={report.isDemo ? "demo" : "live"} isSampleData={report.isDemo} />
                    {report.executionTrace && (
                      <span className="text-[10px] font-mono text-sky-300 px-2 py-0.5 rounded bg-sky-950/50 border border-sky-800/40">
                        {RETRIEVAL_MODE_LABELS[report.executionTrace.retrievalMode]}
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-white mt-1">{report.title}</h3>
                </div>
                <div className="text-right font-mono text-[11px]">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border ${report.evidenceStatus === "grounded"
                      ? "bg-emerald-950/50 text-emerald-300 border-emerald-700/50"
                      : report.evidenceStatus === "partial"
                        ? "bg-amber-950/50 text-amber-300 border-amber-700/50"
                        : "bg-rose-950/50 text-rose-300 border-rose-700/50"
                      }`}
                  >
                    {report.evidenceStatus === "grounded" ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : (
                      <AlertTriangle className="w-3 h-3" />
                    )}
                    {report.evidenceStatus?.toUpperCase() ?? report.confidence}
                  </span>
                </div>
              </div>

              {/* Phase 3 Agent Execution Observatory */}
              {observatory && (
                <div
                  data-testid="agent-observatory"
                  className="p-4 rounded-lg bg-[#0e141f] border border-indigo-700/50 space-y-3"
                >
                  <button
                    type="button"
                    onClick={() => setShowObservatory((v) => !v)}
                    className="w-full flex flex-wrap items-center justify-between gap-2 text-left"
                  >
                    <span className="text-xs font-bold text-indigo-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Bot className="w-4 h-4 text-indigo-400" /> Agent Execution Observatory ({observatory.mode})
                    </span>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                      <span className="px-2 py-0.5 rounded bg-indigo-950/60 border border-indigo-700/50 text-indigo-200">
                        {observatory.executionOrigin === "live_gemini_adk"
                          ? "LIVE GEMINI ADK"
                          : "OFFLINE ADK TOOLS FALLBACK"}
                      </span>
                      <span className="text-slate-400">{observatory.totalLatencyMs} ms</span>
                      {showObservatory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </div>
                  </button>

                  {showObservatory && (
                    <div className="space-y-3 pt-1">
                      <div className="flex flex-wrap gap-3 text-[11px] font-mono text-slate-400">
                        <span>Status: <strong className="text-slate-200">{observatory.status}</strong></span>
                        <span>Model: <strong className="text-slate-200">{observatory.model}</strong></span>
                        <span>Provider: <strong className="text-slate-200">{observatory.provider}</strong></span>
                        <span>Tokens: {observatory.tokenUsage.inputTokens} in / {observatory.tokenUsage.outputTokens} out</span>
                        <span>Cost: ${observatory.tokenUsage.estimatedUsd.toFixed(6)}</span>
                        <span>Started: {observatory.startedAt}</span>
                      </div>

                      {observatory.fallbackDisclosure && (
                        <div className="p-2.5 rounded bg-slate-900/90 border border-slate-700 text-[11px] text-slate-300 flex items-start gap-2">
                          <Info className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                          <span>{observatory.fallbackDisclosure}</span>
                        </div>
                      )}

                      {observatory.errors.length > 0 && (
                        <div className="p-2.5 rounded bg-rose-950/30 border border-rose-500/40 text-[11px] text-rose-200">
                          {observatory.errors.join(" • ")}
                        </div>
                      )}

                      {observatory.guardrailsTriggered.length > 0 && (
                        <div className="p-2.5 rounded bg-amber-950/30 border border-amber-500/40 text-[11px] text-amber-200 flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
                          <span>Guardrails Triggered: {observatory.guardrailsTriggered.join(", ")}</span>
                        </div>
                      )}

                      {observatory.approvalRequired && report?.matchedOpportunities?.[0]?.id && (
                        <div className="p-3 rounded bg-amber-950/25 border border-amber-500/50 text-xs flex flex-wrap items-center justify-between gap-2">
                          <span className="text-amber-200">{observatory.approvalPrompt}</span>
                          <button
                            type="button"
                            onClick={() =>
                              executeQuery({
                                humanApproved: true,
                                requestSaveId: report.matchedOpportunities![0].id,
                              })
                            }
                            className="px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 text-black font-bold text-[11px]"
                          >
                            Approve & Save to Tracker
                          </button>
                        </div>
                      )}

                      {/* Strategic Briefing & Next Actions */}
                      <div className="p-3 rounded bg-[#090d14] border border-slate-800 space-y-1.5 text-xs">
                        <div className="font-semibold text-indigo-300 text-[11px] uppercase tracking-wider">
                          Orchestrator Briefing & Decisions
                        </div>
                        <p className="text-slate-200">{observatory.strategicBriefing}</p>
                        {observatory.recommendedActions.length > 0 && (
                          <ul className="list-disc pl-4 text-[11px] text-slate-300 space-y-0.5 pt-1">
                            {observatory.recommendedActions.map((act, i) => (
                              <li key={i}>{act}</li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Agent Decision Steps */}
                      {observatory.agents.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider">
                            Agent Steps ({observatory.agents.length})
                          </div>
                          {observatory.agents.map((ag, idx) => (
                            <div
                              key={idx}
                              className="p-2.5 rounded bg-[#090d14] border border-slate-800 text-xs flex flex-col gap-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-cyan-300">
                                  {ag.agentName} <span className="text-slate-400 font-normal">({ag.role})</span>
                                </span>
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">
                                  {ag.status.toUpperCase()} • {ag.durationMs} ms
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-300">{ag.decisionSummary}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* MCP Tool Calls & Guardrail Log */}
                      {observatory.toolCalls.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                            <Terminal className="w-3.5 h-3.5 text-sky-400" /> MCP Tool Invocations ({observatory.toolCalls.length})
                          </div>
                          {observatory.toolCalls.map((tc) => (
                            <div
                              key={tc.callId}
                              className="p-2 rounded bg-[#090d14] border border-slate-800/90 text-[11px] font-mono space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-sky-300">
                                  {tc.agentName} → {tc.toolName}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] ${tc.status === "allowed"
                                    ? "bg-emerald-950/60 text-emerald-300"
                                    : "bg-rose-950/60 text-rose-300"
                                    }`}
                                >
                                  {tc.status} • {tc.durationMs} ms
                                </span>
                              </div>
                              <div className="text-[10px] font-sans text-slate-400">
                                {tc.blockedReason ?? tc.resultSummary}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Graph RAG Paths & Cross-Domain Opportunity Hypotheses */}
              {report.graphRagTrace && report.graphRagTrace.linkedEntities.length > 0 && (
                <div
                  data-testid="graph-rag-panel"
                  className="p-4 rounded-lg bg-[#0e141f] border border-emerald-800/50 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-emerald-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Network className="w-3.5 h-3.5" /> Graph RAG Multi-Hop Evidence ({report.graphRagTrace.paths.length} paths)
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {report.graphRagTrace.verifiedEdgeCount} verified edges • {report.graphRagTrace.inferredEdgeCount} inferred edges
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {report.graphRagTrace.linkedEntities.map((ent) => (
                      <span
                        key={ent.id}
                        className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-950/50 border border-emerald-700/40 text-emerald-200"
                      >
                        {ent.name} ({ent.entityType.replace(/_/g, " ")})
                      </span>
                    ))}
                  </div>
                  {(report.graphHypotheses ?? []).map((hyp) => (
                    <div key={hyp.hypothesisId} className="p-2.5 rounded bg-[#090d14] border border-slate-800 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-white">{hyp.title}</span>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                            hyp.verificationStatus === "verified_evidence"
                              ? "bg-emerald-950/50 text-emerald-300 border-emerald-700/50"
                              : "bg-amber-950/50 text-amber-300 border-amber-700/50"
                          }`}
                        >
                          {hyp.verificationStatus === "verified_evidence" ? "VERIFIED PATH" : "HYPOTHESIS"}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300">{hyp.reasoning}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Research Evidence Panel: Methodology, Freshness Summary, Limitations & Claims */}
              <div
                data-testid="research-evidence-panel"
                className="p-4 rounded-lg bg-[#0e141f] border border-cyan-900/50 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" /> Research Evidence & Grounded Claims
                  </span>
                  {report.executionTrace && (
                    <span className="text-[10px] font-mono text-slate-400">
                      Method: {report.executionTrace.retrievalMode} • Embedder: {report.executionTrace.embeddingProvider} • Vector: {report.executionTrace.vectorBackend ?? "sqlite_memory"} • Cache: {report.executionTrace.cacheStats.redisCacheHit ? "HIT" : "MISS"} ({report.executionTrace.cacheStats.cacheBackend ?? "memory_fallback"}) • Synthesis: {report.executionTrace.synthesisMode}
                    </span>
                  )}
                </div>

                {/* Evidence Limitations & Fallback Disclosure */}
                {(report.missingEvidenceNote || report.executionTrace?.fallbackDisclosure) && (
                  <div className="space-y-2">
                    {report.missingEvidenceNote && (
                      <div className="p-3 rounded-lg bg-amber-950/25 border border-amber-500/40 text-amber-200 text-xs flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-semibold text-amber-300 text-[11px] uppercase tracking-wider">Evidence Limitation</div>
                          <span>{report.missingEvidenceNote}</span>
                        </div>
                      </div>
                    )}
                    {report.executionTrace?.fallbackDisclosure && (
                      <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-700 text-slate-300 text-[11px] flex items-start gap-2">
                        <Info className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                        <span>{report.executionTrace.fallbackDisclosure}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Grounded Claim-Level Citations */}
                {report.claims && report.claims.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider">
                      Grounded Claims ({report.claims.length})
                    </div>
                    <div className="space-y-2">
                      {report.claims.map((claim, idx) => (
                        <div key={idx} className="p-2.5 rounded bg-[#090d14] border border-slate-800 text-xs space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${claim.verified
                                ? "bg-emerald-950/50 text-emerald-300 border-emerald-700/50"
                                : "bg-amber-950/50 text-amber-300 border-amber-700/50"
                                }`}
                            >
                              {claim.verified
                                ? "LEXICAL HEURISTIC SUPPORT"
                                : claim.contradictionDetected
                                ? "CONTRADICTION / CONFLICT"
                                : "UNVERIFIED (HEURISTIC)"}{" "}
                              • Overlap {Math.round((claim.evidenceSupportScore ?? 0) * 100)}%
                            </span>
                            {claim.verificationNote && (
                              <span className="text-[10px] text-amber-300">{claim.verificationNote}</span>
                            )}
                          </div>
                          <p className="text-slate-200">{claim.text}</p>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {claim.citations.map((cit) => (
                              <a
                                key={cit.chunkId}
                                href={cit.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-950/50 border border-cyan-800/50 text-[10px] font-mono text-cyan-300 hover:underline"
                              >
                                [{cit.chunkId}] {cit.sourceName} <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Matched Opportunities */}
              {report.matchedOpportunities && report.matchedOpportunities.length > 0 && (
                <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800 space-y-2.5">
                  <span className="text-xs font-bold text-emerald-400 uppercase tracking-wider block">
                    Retrieved Matching Opportunities ({report.matchedOpportunities.length})
                  </span>
                  <div className="space-y-2">
                    {report.matchedOpportunities.map((m) => (
                      <div
                        key={m.id}
                        className="p-3 rounded-lg bg-[#090d14] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <DataOriginBadge freshness={m.freshness} isSampleData={m.freshness === "demo"} />
                            <DeadlineBadge deadline={m.deadline} />
                            <span className="text-[10px] font-mono text-slate-400">
                              Score: {m.relevanceScore.toFixed(3)}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-white truncate">{m.title}</div>
                          <div className="text-[11px] text-slate-400">{m.organization} • {m.category}</div>
                        </div>
                        {m.url && (
                          <a
                            href={m.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-cyan-400 hover:underline inline-flex items-center gap-1 shrink-0"
                          >
                            Source <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Current Signals */}
              {report.currentSignals.length > 0 && (
                <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800 space-y-2">
                  <span className="text-xs font-bold text-sky-400 uppercase tracking-wider flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" /> Retrieved Signals ({report.currentSignals.length})
                  </span>
                  <ul className="space-y-1.5 text-xs text-slate-300">
                    {report.currentSignals.map((sig, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <span className="text-cyan-400 font-bold">•</span>
                        <span>{sig}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Evidence Excerpts */}
              {report.evidenceExcerpts && report.evidenceExcerpts.length > 0 && (
                <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800 space-y-2">
                  <span className="text-xs font-bold text-cyan-400 uppercase tracking-wider block">
                    Supporting Chunk Excerpts ({report.evidenceExcerpts.length})
                  </span>
                  <div className="space-y-2">
                    {report.evidenceExcerpts.slice(0, 6).map((ex) => (
                      <div key={ex.chunkId ?? ex.id} className="p-2.5 rounded bg-[#090d14] border border-slate-800 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-semibold text-slate-200">{ex.sourceName}: {ex.title}</div>
                          <div className="flex items-center gap-1.5 font-mono text-[10px]">
                            <DataOriginBadge freshness={ex.freshness} isSampleData={ex.freshness === "demo"} />
                            {ex.chunkId && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                                {ex.chunkId}
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-slate-400 italic">&ldquo;{ex.excerpt}&rdquo;</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Research Execution Trace */}
              {report.executionTrace && (
                <div
                  data-testid="research-execution-trace"
                  className="p-4 rounded-lg bg-[#0e141f] border border-slate-800 space-y-2"
                >
                  <button
                    type="button"
                    onClick={() => setShowTrace((v) => !v)}
                    className="w-full flex items-center justify-between text-xs font-bold text-slate-300 uppercase tracking-wider"
                  >
                    <span className="flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-cyan-400" /> Research Execution Trace ({report.executionTrace.totalLatencyMs} ms)
                    </span>
                    {showTrace ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>
                  {showTrace && (
                    <div className="space-y-2 pt-1 text-[11px] font-mono">
                      <div className="flex flex-wrap gap-3 text-slate-400">
                        <span>Cache: {report.executionTrace.cacheStats.hits} hits / {report.executionTrace.cacheStats.misses} misses</span>
                        <span>Tokens: {report.executionTrace.costEstimate.embeddingTokens} emb + {report.executionTrace.costEstimate.llmInputTokens + report.executionTrace.costEstimate.llmOutputTokens} llm</span>
                        <span>Est. Cost: ${report.executionTrace.costEstimate.estimatedUsd.toFixed(6)}</span>
                      </div>
                      <div className="space-y-1">
                        {report.executionTrace.stages.map((st, idx) => (
                          <div key={idx} className="p-2 rounded bg-[#090d14] border border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-slate-300">
                            <span>
                              <span className="text-cyan-400">{st.stage}</span> ({st.candidateCount} items)
                            </span>
                            <span className="text-slate-400">{st.durationMs} ms</span>
                            <div className="w-full text-[10px] font-sans text-slate-400">{st.notes}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Historical Precedents */}
              <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800 space-y-1.5">
                <span className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-cyan-400" /> Historical Context (Archive)
                </span>
                <p className="text-xs text-slate-300 whitespace-pre-line leading-relaxed">
                  {report.historicalContext}
                </p>
              </div>

              {/* Traceable Sources */}
              {report.sources.length > 0 && (
                <div className="pt-2">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-2">
                    Traceable Source URLs ({report.sources.length}):
                  </span>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {report.sources.map((src, i) => (
                      <a
                        key={i}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1 rounded bg-[#090d14] border border-slate-700 text-cyan-300 hover:underline flex items-center gap-1 max-w-full truncate"
                      >
                        <span className="truncate">{src.title}</span> <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              Enter a query to run hybrid RAG or lexical retrieval across persisted live opportunities and signals.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
