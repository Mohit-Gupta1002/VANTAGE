"use client";

import { useCallback, useEffect, useState } from "react";
import type { GraphPathStep, KgEdge, KgEntity, KgEntityType } from "@/types";
import { Network, RefreshCw, Search, ShieldCheck, Sparkles, ExternalLink } from "lucide-react";

interface GraphApiResponse {
  totalEntities: number;
  totalEdges: number;
  entities: KgEntity[];
  edges: KgEdge[];
  paths: GraphPathStep[][];
  verifiedEdgesCount: number;
  inferredEdgesCount: number;
}

const ENTITY_TYPES: Array<KgEntityType | "All"> = [
  "All",
  "opportunity",
  "organization",
  "technology",
  "regulation",
  "government_programme",
  "industry",
  "geography",
  "skill",
  "research_topic",
  "university",
  "historical_event",
];

export function KnowledgeGraphView({
  onSelectQuery,
}: {
  onSelectQuery?: (query: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [entityType, setEntityType] = useState<string>("All");
  const [viewMode, setViewMode] = useState<"paths" | "table">("paths");
  const [selectedEntity, setSelectedEntity] = useState<KgEntity | null>(null);
  const [data, setData] = useState<GraphApiResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadGraph = useCallback(async (focusId?: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set("q", query.trim());
      if (entityType !== "All") qs.set("entityType", entityType);
      if (focusId) qs.set("entityId", focusId);
      const res = await fetch(`/api/graph?${qs.toString()}`);
      const json = (await res.json()) as GraphApiResponse & { error?: string };
      if (!res.ok) {
        setErrorMsg(json.error ?? "Failed to load Knowledge Graph");
        return;
      }
      setData(json);
      if (!focusId && json.entities.length > 0) {
        setSelectedEntity(json.entities[0]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error loading graph");
    } finally {
      setLoading(false);
    }
  }, [entityType, query]);

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams();
    if (query.trim()) qs.set("q", query.trim());
    if (entityType !== "All") qs.set("entityType", entityType);
    fetch(`/api/graph?${qs.toString()}`)
      .then((res) => res.json().then((json) => ({ ok: res.ok, json })))
      .then(({ ok, json }) => {
        if (!active) return;
        const typed = json as GraphApiResponse & { error?: string };
        if (!ok) {
          setErrorMsg(typed.error ?? "Failed to load Knowledge Graph");
          return;
        }
        setData(typed);
        setErrorMsg(null);
        if (typed.entities.length > 0) {
          setSelectedEntity((prev) => prev ?? typed.entities[0]);
        }
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : "Network error loading graph");
      });
    return () => {
      active = false;
    };
  }, [entityType, query]);

  const handleRebuild = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/graph", { method: "POST" });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(j.error ?? "Unlock workstation to rebuild Knowledge Graph");
        return;
      }
      await loadGraph();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div data-testid="knowledge-graph-explorer" className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Network className="w-6 h-6 text-cyan-400" /> Knowledge Graph Explorer
          </h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Evidence-grounded entity-relationship graph connecting opportunities, organizations, technologies, regulations, geographies, and programmes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data && (
            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-300 bg-[#0c1017] border border-slate-800 px-3 py-1.5 rounded-lg">
              <span>{data.totalEntities} Entities</span>
              <span>•</span>
              <span className="text-emerald-400">{data.verifiedEdgesCount} Verified Edges</span>
              <span>•</span>
              <span className="text-amber-300">{data.inferredEdgesCount} Inferred</span>
            </div>
          )}
          <button
            type="button"
            onClick={handleRebuild}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg bg-[#0c1017] border border-slate-700 hover:border-cyan-500 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Sync Graph
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search entities (e.g., DPDP, Bengaluru, Document Intelligence, MeitY)..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0c1017] border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
          />
        </div>
        <select
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
          aria-label="Entity Type Filter"
          className="px-3 py-2 rounded-lg bg-[#0c1017] border border-slate-700 text-xs text-slate-200"
        >
          {ENTITY_TYPES.map((t) => (
            <option key={t} value={t}>
              {t === "All" ? "All Entity Types" : t.replace(/_/g, " ")}
            </option>
          ))}
        </select>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-950/30 border border-rose-500/40 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Entities Column */}
        <div className="lg:col-span-5 p-4 rounded-xl bg-[#0c1017] border border-slate-800 space-y-2.5 max-h-[540px] overflow-y-auto">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Normalized Entities ({data?.entities.length ?? 0})
          </div>
          {(data?.entities ?? []).map((ent) => {
            const active = selectedEntity?.id === ent.id;
            return (
              <button
                key={ent.id}
                type="button"
                onClick={() => {
                  setSelectedEntity(ent);
                  void loadGraph(ent.id);
                }}
                className={`w-full text-left p-3 rounded-lg border transition space-y-1 ${
                  active
                    ? "bg-cyan-950/30 border-cyan-500/60"
                    : "bg-[#080c13] border-slate-800 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white truncate">{ent.name}</span>
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 shrink-0">
                    {ent.entityType.replace(/_/g, " ")}
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 font-mono truncate">
                  {ent.normalizedKey} {ent.aliases.length > 0 ? `• Aliases: ${ent.aliases.join(", ")}` : ""}
                </div>
              </button>
            );
          })}
        </div>

        {/* Relationships & Multi-Hop Evidence Panel */}
        <div className="lg:col-span-7 p-4 rounded-xl bg-[#0c1017] border border-slate-800 space-y-4">
          {selectedEntity ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-800">
                <div>
                  <span className="text-[10px] font-mono uppercase text-cyan-400">
                    {selectedEntity.entityType.replace(/_/g, " ")} • {selectedEntity.verificationStatus === "verified_evidence" ? "Verified Evidence" : "Inferred"}
                  </span>
                  <h2 className="text-base font-bold text-white">{selectedEntity.name}</h2>
                  <p className="text-[11px] text-slate-400">Provenance: {selectedEntity.provenance}</p>
                </div>
                {onSelectQuery && (
                  <button
                    type="button"
                    onClick={() => onSelectQuery(`${selectedEntity.name} opportunities connections`)}
                    className="px-3 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 text-xs font-semibold hover:bg-cyan-500/25 flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Run Graph RAG Query
                  </button>
                )}
              </div>

              {/* Multi-Hop Relationship Paths OR Accessible Screen-Reader Relationship Matrix */}
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                    Connected Relationship Paths ({data?.paths.length ?? 0})
                  </div>
                  <div className="inline-flex rounded-lg bg-[#080c13] border border-slate-800 p-0.5 text-[11px]" role="group" aria-label="Graph view mode">
                    <button
                      type="button"
                      onClick={() => setViewMode("paths")}
                      aria-pressed={viewMode === "paths"}
                      className={`px-2 py-1 rounded ${
                        viewMode === "paths" ? "bg-cyan-500/20 text-cyan-300 font-semibold" : "text-slate-300"
                      }`}
                    >
                      Paths View
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("table")}
                      aria-pressed={viewMode === "table"}
                      className={`px-2 py-1 rounded ${
                        viewMode === "table" ? "bg-cyan-500/20 text-cyan-300 font-semibold" : "text-slate-300"
                      }`}
                    >
                      Accessible Table
                    </button>
                  </div>
                </div>
                {(data?.paths ?? []).length === 0 ? (
                  <p className="text-xs text-slate-400">No multi-hop edges recorded for this node yet.</p>
                ) : viewMode === "table" ? (
                  <div className="overflow-x-auto rounded-lg border border-slate-800 bg-[#080c13]">
                    <table
                      role="table"
                      aria-label={`Relationships for ${selectedEntity.name}`}
                      className="w-full text-left border-collapse text-xs"
                    >
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-300 bg-[#0b1019]">
                          <th scope="col" className="px-3 py-2">Source</th>
                          <th scope="col" className="px-3 py-2">Relation</th>
                          <th scope="col" className="px-3 py-2">Target</th>
                          <th scope="col" className="px-3 py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {(data?.paths ?? []).flat().map((step, tIdx) => (
                          <tr key={`${step.edgeId}-${tIdx}`} className="hover:bg-slate-900/50">
                            <td className="px-3 py-2 font-medium text-white">{step.fromName}</td>
                            <td className="px-3 py-2 font-mono text-[11px] text-indigo-300">{step.relationType}</td>
                            <td className="px-3 py-2 font-medium text-cyan-300">{step.toName}</td>
                            <td className="px-3 py-2">
                              {step.verificationStatus === "verified_evidence" ? "Verified" : "Hypothesis"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  (data?.paths ?? []).map((path, idx) => (
                    <div key={idx} className="p-3 rounded-lg bg-[#080c13] border border-slate-800 space-y-2">
                      {path.map((step, sIdx) => (
                        <div key={sIdx} className="text-xs space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-white">{step.fromName}</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-950/60 border border-indigo-700/40 text-indigo-200">
                              {step.relationType}
                            </span>
                            <span className="font-semibold text-cyan-300">{step.toName}</span>
                            <span
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded inline-flex items-center gap-1 ${
                                step.verificationStatus === "verified_evidence"
                                  ? "bg-emerald-950/50 text-emerald-300 border border-emerald-700/40"
                                  : "bg-amber-950/50 text-amber-300 border border-amber-700/40"
                              }`}
                            >
                              <ShieldCheck className="w-2.5 h-2.5" />
                              {step.verificationStatus === "verified_evidence" ? "Verified" : "Hypothesis"}
                            </span>
                          </div>
                          {step.evidenceExcerpt && (
                            <p className="text-[11px] text-slate-400 pl-2 border-l border-slate-700">
                              {step.evidenceExcerpt}
                            </p>
                          )}
                          {step.sourceUrl && (
                            <a
                              href={step.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[10px] text-cyan-400 hover:underline pl-2"
                            >
                              Source provenance <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-slate-400">
              Select an entity to inspect verified relationships and multi-hop evidence paths.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
