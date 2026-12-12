"use client";

import React, { useState, useMemo } from "react";
import type { DataFreshness, IntelligenceSignal, SourceHealthRecord } from "@/types";
import { DOMAINS_LIST } from "@/lib/data/domains";
import { DataOriginBadge } from "../shared/FreshnessBadge";
import {
  Search,
  ExternalLink,
  Globe,
  Info,
  RefreshCw,
  Database,
  AlertTriangle,
} from "lucide-react";

interface IntelligenceFeedViewProps {
  signals: IntelligenceSignal[];
  sourceHealth?: SourceHealthRecord[];
  isLoading?: boolean;
  isSyncing?: boolean;
  errorMessage?: string | null;
  onTriggerSync?: (sourceIds?: string[]) => void;
  onOpenResearchModal?: (query: string) => void;
}

export function IntelligenceFeedView({
  signals,
  sourceHealth = [],
  isLoading = false,
  isSyncing = false,
  errorMessage = null,
  onTriggerSync,
}: IntelligenceFeedViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDomain, setSelectedDomain] = useState<string>("All");
  const [selectedSignalType, setSelectedSignalType] = useState<string>("All");
  const [selectedFreshness, setSelectedFreshness] = useState<"all" | DataFreshness>("all");
  const [minEvidence, setMinEvidence] = useState<number>(0);
  const [selectedSignalForDetail, setSelectedSignalForDetail] = useState<IntelligenceSignal | null>(null);

  const filteredSignals = useMemo(() => {
    return signals.filter((sig) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        q === "" ||
        sig.title.toLowerCase().includes(q) ||
        sig.summary.toLowerCase().includes(q) ||
        sig.whyItMatters.toLowerCase().includes(q) ||
        sig.tags.some((t) => t.toLowerCase().includes(q));

      const matchesDomain = selectedDomain === "All" || sig.domain === selectedDomain;
      const matchesType = selectedSignalType === "All" || sig.signalType === selectedSignalType;
      const effFreshness: DataFreshness = sig.isSampleData ? "demo" : sig.freshnessStatus ?? "live";
      const matchesFreshness = selectedFreshness === "all" || effFreshness === selectedFreshness;
      const matchesEvidence = sig.evidenceQuality >= minEvidence;

      return matchesSearch && matchesDomain && matchesType && matchesFreshness && matchesEvidence;
    });
  }, [signals, searchQuery, selectedDomain, selectedSignalType, selectedFreshness, minEvidence]);

  const signalTypes = ["All", "Regulatory", "Adoption Shift", "Breakthrough", "Capital Influx", "Grant / Competition", "Policy"];

  return (
    <div className="space-y-6">
      {/* Feed Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
            Current Intelligence Feed & Source Health
          </h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Traceable market signals, research preprints, and live adapter telemetry.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] font-mono px-2.5 py-1 rounded bg-slate-800/80 text-cyan-400 border border-slate-700">
            {filteredSignals.length} Signals
          </span>
          {onTriggerSync && (
            <button
              onClick={() => onTriggerSync()}
              disabled={isSyncing}
              className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-black text-xs font-bold inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />
              {isSyncing ? "Syncing..." : "Sync All Sources"}
            </button>
          )}
        </div>
      </div>

      {errorMessage && (
        <div className="p-3.5 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Source Health Matrix */}
      {sourceHealth.length > 0 && (
        <div className="rounded-xl bg-[#0b0f17] border border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Database className="w-4 h-4 text-cyan-400" /> Source Registry & Ingestion Status
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {sourceHealth.map((src) => (
              <div
                key={src.sourceId}
                className="p-3 rounded-lg bg-[#080c13] border border-slate-800 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white truncate">{src.name}</span>
                  <span
                    className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded ${
                      src.status === "healthy"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : src.status === "degraded"
                        ? "bg-amber-500/15 text-amber-300"
                        : src.status === "failing"
                        ? "bg-rose-500/15 text-rose-300"
                        : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {src.status === "never_synced" ? "idle" : src.status}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                  <span>Persisted: {src.itemsPersisted}</span>
                  <span>{src.lastLatencyMs !== null ? `${src.lastLatencyMs}ms` : "—"}</span>
                </div>
                {src.lastError && (
                  <p className="text-[10px] text-rose-300 truncate" title={src.lastError}>
                    {src.lastError}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="p-4 rounded-xl bg-[#0b0f17] border border-slate-800 space-y-4">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search signals by keyword, paper topic, or tag..."
            className="w-full pl-10 pr-4 py-2 bg-[#080c13] border border-slate-700/80 rounded-lg text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-slate-400 font-medium mb-1">Domain / Sector</label>
            <select
              value={selectedDomain}
              onChange={(e) => setSelectedDomain(e.target.value)}
              className="w-full bg-[#080c13] border border-slate-700 rounded-lg px-3 py-1.5 text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="All">All Domains</option>
              {DOMAINS_LIST.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Signal Type</label>
            <select
              value={selectedSignalType}
              onChange={(e) => setSelectedSignalType(e.target.value)}
              className="w-full bg-[#080c13] border border-slate-700 rounded-lg px-3 py-1.5 text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              {signalTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Data Freshness</label>
            <select
              value={selectedFreshness}
              onChange={(e) => setSelectedFreshness(e.target.value as "all" | DataFreshness)}
              className="w-full bg-[#080c13] border border-slate-700 rounded-lg px-3 py-1.5 text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="all">All</option>
              <option value="live">Live</option>
              <option value="cached">Cached</option>
              <option value="demo">Demo</option>
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1 text-slate-400">
              <span className="font-medium">Min Evidence Quality:</span>
              <span className="font-mono text-cyan-400 font-bold">{minEvidence}/100</span>
            </div>
            <input
              type="range"
              min="0"
              max="90"
              step="5"
              value={minEvidence}
              onChange={(e) => setMinEvidence(Number(e.target.value))}
              className="w-full accent-cyan-500 cursor-pointer"
            />
          </div>
        </div>
      </div>

      {/* Signals Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-56 rounded-xl bg-[#0c1017] border border-slate-800 animate-pulse" />
          ))}
        </div>
      ) : filteredSignals.length === 0 ? (
        <div className="p-12 text-center rounded-xl bg-[#0b0f17] border border-slate-800 space-y-3">
          <Info className="w-8 h-8 text-slate-500 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-300">No signals match your filter criteria</h3>
          <button
            onClick={() => {
              setSearchQuery("");
              setSelectedDomain("All");
              setSelectedSignalType("All");
              setSelectedFreshness("all");
              setMinEvidence(0);
            }}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filteredSignals.map((signal) => (
            <div
              key={signal.id}
              onClick={() => setSelectedSignalForDetail(signal)}
              className="cursor-pointer group rounded-xl bg-[#0c1017] border border-slate-800 hover:border-cyan-500/40 p-5 space-y-3.5 flex flex-col justify-between transition-all duration-200 hover:shadow-lg hover:shadow-cyan-950/20"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-cyan-950/60 text-cyan-400 border border-cyan-800/40">
                      {signal.domain}
                    </span>
                    <DataOriginBadge freshness={signal.freshnessStatus} isSampleData={signal.isSampleData} />
                  </div>
                  <div className="flex items-center gap-2 text-slate-400 font-mono">
                    <span className="flex items-center gap-1">
                      <Globe className="w-3 h-3" /> {signal.geography}
                    </span>
                    <span>•</span>
                    <span>{signal.publishedAt}</span>
                  </div>
                </div>

                <h3 className="text-sm sm:text-base font-bold text-white group-hover:text-cyan-300 transition">
                  {signal.title}
                </h3>

                <p className="text-xs text-slate-300 leading-relaxed line-clamp-3">
                  {signal.summary}
                </p>

                <div className="p-3 rounded-lg bg-[#080c13] border border-slate-800/80 space-y-1">
                  <span className="text-[10px] font-semibold text-cyan-400 uppercase tracking-wider block">
                    Strategic Significance
                  </span>
                  <p className="text-xs text-slate-300 leading-relaxed">{signal.whyItMatters}</p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold px-2 py-0.5 rounded text-[10px] bg-slate-800 text-slate-300 border border-slate-700">
                    {signal.verificationStatus}
                  </span>
                  <span className="text-[11px] font-mono text-cyan-400 font-semibold">
                    EQ: {signal.evidenceQuality}/100
                  </span>
                </div>

                <a
                  href={signal.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-slate-400 hover:text-cyan-300 text-xs font-medium inline-flex items-center gap-1 transition"
                >
                  {signal.sourceName} <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Detail Modal for Selected Signal */}
      {selectedSignalForDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-2xl bg-[#0c1017] border border-slate-800 rounded-xl p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-cyan-400 px-2 py-0.5 rounded bg-cyan-950/60 border border-cyan-800/40">
                    {selectedSignalForDetail.domain}
                  </span>
                  <DataOriginBadge
                    freshness={selectedSignalForDetail.freshnessStatus}
                    isSampleData={selectedSignalForDetail.isSampleData}
                  />
                </div>
                <h2 className="text-lg font-bold text-white mt-2">{selectedSignalForDetail.title}</h2>
              </div>
              <button
                onClick={() => setSelectedSignalForDetail(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <p className="text-sm text-slate-200 leading-relaxed bg-[#080c13] p-4 rounded-lg border border-slate-800">
              {selectedSignalForDetail.summary}
            </p>

            <div className="grid grid-cols-2 gap-3 text-xs p-3 rounded-lg bg-[#080c13] border border-slate-800">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase">Published</span>
                <span className="font-mono text-white">{selectedSignalForDetail.publishedAt}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase">Retrieved</span>
                <span className="font-mono text-white">{selectedSignalForDetail.retrievedAt.slice(0, 10)}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase">Evidence Quality</span>
                <span className="font-mono text-cyan-400 font-bold">
                  {selectedSignalForDetail.evidenceQuality} / 100
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase">Verification Status</span>
                <span className="text-emerald-400 font-semibold">
                  {selectedSignalForDetail.verificationStatus}
                </span>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-between">
              <a
                href={selectedSignalForDetail.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold inline-flex items-center gap-1.5 transition"
              >
                Inspect Primary Source <ExternalLink className="w-3.5 h-3.5" />
              </a>

              <button
                onClick={() => setSelectedSignalForDetail(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
