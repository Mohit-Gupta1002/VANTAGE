"use client";

import React from "react";
import type {
  IntelligenceSignal,
  IntersectionHypothesis,
  Opportunity,
  SourceHealthRecord,
  StorageStats,
  UserProfile,
} from "@/types";
import { ScoreDisplay } from "../shared/ScoreDisplay";
import { DataOriginBadge, DeadlineBadge, SourceQualityBadge } from "../shared/FreshnessBadge";
import {
  TrendingUp,
  ExternalLink,
  ChevronRight,
  Zap,
  Layers,
  ArrowUpRight,
  Sparkles,
  Bookmark,
  RefreshCw,
  AlertTriangle,
  Database,
} from "lucide-react";

interface OverviewViewProps {
  signals: IntelligenceSignal[];
  opportunities: Opportunity[];
  intersections: IntersectionHypothesis[];
  profile: UserProfile;
  dataOrigin: "live" | "cached" | "demo";
  lastSyncedAt: string | null;
  storageStats: StorageStats | null;
  sourceHealth: SourceHealthRecord[];
  isLoading: boolean;
  isSyncing: boolean;
  errorMessage: string | null;
  onTriggerSync: () => void;
  onSelectOpportunity: (opp: Opportunity) => void;
  onNavigateTab: (tab: string) => void;
  onSaveOpportunity: (oppId: string) => void;
  savedOpportunityIds: string[];
}

export function OverviewView({
  signals,
  opportunities,
  intersections,
  profile,
  dataOrigin,
  lastSyncedAt,
  storageStats,
  sourceHealth,
  isLoading,
  isSyncing,
  errorMessage,
  onTriggerSync,
  onSelectOpportunity,
  onNavigateTab,
  onSaveOpportunity,
  savedOpportunityIds,
}: OverviewViewProps) {
  const activeOpportunities = opportunities.filter((o) => !o.isExpired);
  const topOpportunities = (activeOpportunities.length > 0 ? activeOpportunities : opportunities).slice(0, 3);
  const featuredIntersection = intersections[0];
  const healthyCount = sourceHealth.filter((s) => s.status === "healthy").length;

  return (
    <div className="space-y-6">
      {/* Error Alert */}
      {errorMessage && (
        <div className="p-3.5 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            onClick={onTriggerSync}
            className="px-3 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold shrink-0"
          >
            Retry Sync
          </button>
        </div>
      )}

      {/* Intelligence Briefing Banner */}
      <div className="relative overflow-hidden rounded-xl bg-gradient-to-r from-[#0d1624] via-[#0f1b2d] to-[#0c1421] border border-cyan-900/40 p-6 shadow-lg">
        <div className="absolute top-0 right-0 w-96 h-96 bg-cyan-500/5 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-500/10 text-cyan-400 border border-cyan-500/30">
                <Sparkles className="w-3 h-3" /> Strategic Intelligence Brief
              </span>
              <DataOriginBadge freshness={dataOrigin} isSampleData={dataOrigin === "demo"} />
              <span className="text-[11px] text-slate-400 font-mono">
                {lastSyncedAt
                  ? `Synced ${new Date(lastSyncedAt).toLocaleString()}`
                  : "Not yet synced"}
              </span>
            </div>

            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              {dataOrigin === "demo"
                ? "Demonstration Dataset Active — Sync Live Sources to Ingest Real Opportunities"
                : `${activeOpportunities.length} Active Opportunities & ${signals.length} Live Signals Indexed`}
            </h1>
            <p className="text-slate-300 text-xs sm:text-sm leading-relaxed">
              {dataOrigin === "demo"
                ? "You are viewing clearly labeled DEMO seed data. Trigger Live Sync to retrieve real hackathons, grants, conferences, remote roles, and AI research signals."
                : `Backed by ${healthyCount}/${sourceHealth.length || 8} verified public sources persisted in ${storageStats?.backend.toUpperCase() ?? "SQLite"} (${storageStats?.expiredOpportunities ?? 0} expired opportunities tracked separately).`}
            </p>
          </div>

          <div className="flex flex-wrap lg:flex-col items-start lg:items-end gap-2.5 shrink-0">
            <button
              onClick={onTriggerSync}
              disabled={isSyncing}
              className="px-4 py-2.5 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-black shadow-md transition flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />
              {isSyncing ? "Ingesting Sources..." : "Sync Live Sources"}
            </button>
            <button
              onClick={() => onNavigateTab("discover")}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1"
            >
              Browse Opportunity Feed <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Source Health Telemetry Strip */}
      {sourceHealth.length > 0 && (
        <div className="rounded-xl bg-[#0b0f17] border border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-300 uppercase tracking-wider">
              <Database className="w-3.5 h-3.5 text-cyan-400" /> Live Source Adapter Health
            </div>
            <button
              onClick={() => onNavigateTab("feed")}
              className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1"
            >
              Full Source Diagnostics <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {sourceHealth.map((src) => {
              const statusStyle =
                src.status === "healthy"
                  ? "border-emerald-800/50 bg-emerald-950/20 text-emerald-300"
                  : src.status === "degraded"
                  ? "border-amber-800/50 bg-amber-950/20 text-amber-300"
                  : src.status === "failing"
                  ? "border-rose-800/50 bg-rose-950/20 text-rose-300"
                  : "border-slate-800 bg-[#0e141f] text-slate-400";
              return (
                <div
                  key={src.sourceId}
                  className={`p-2 rounded-lg border text-[11px] space-y-0.5 ${statusStyle}`}
                  title={src.lastError ?? `${src.name}: ${src.itemsPersisted} persisted`}
                >
                  <div className="font-semibold truncate text-slate-200">{src.name.split(" ")[0]}</div>
                  <div className="font-mono text-[10px] flex items-center justify-between">
                    <span className="uppercase">{src.status === "never_synced" ? "idle" : src.status}</span>
                    {src.lastLatencyMs !== null && <span>{src.lastLatencyMs}ms</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Action Queue & User Advantage Profile Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Action Queue */}
        <div className="lg:col-span-2 rounded-xl bg-[#0b0f17] border border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Priority Action Queue
              </h3>
            </div>
            <button
              onClick={() => onNavigateTab("tracker")}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1"
            >
              View Full Tracker <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-20 rounded-lg bg-[#0e141f] border border-slate-800 animate-pulse" />
              ))}
            </div>
          ) : topOpportunities.length === 0 ? (
            <div className="p-6 text-center rounded-lg bg-[#0e141f] border border-slate-800 text-xs text-slate-400">
              No active opportunities available. Click &quot;Sync Live Sources&quot; to ingest real opportunities.
            </div>
          ) : (
            <div className="space-y-3">
              {topOpportunities.map((opp, idx) => (
                <div
                  key={opp.id}
                  className="p-3.5 rounded-lg bg-[#0e141f] border border-slate-800 hover:border-slate-700 transition flex items-start justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                          idx === 0 && opp.deadline
                            ? "bg-rose-500/10 text-rose-400 border-rose-500/30"
                            : "bg-sky-500/10 text-sky-400 border-sky-500/30"
                        }`}
                      >
                        {idx === 0 && opp.deadline ? "Time-Sensitive" : `Priority #${idx + 1}`}
                      </span>
                      <DataOriginBadge freshness={opp.freshnessStatus} isSampleData={opp.isSampleData} />
                      <DeadlineBadge deadline={opp.deadline} isExpired={opp.isExpired} />
                    </div>
                    <h4 className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                      {opp.title}
                    </h4>
                    <p className="text-xs text-slate-400 line-clamp-2">
                      {opp.personalFit?.recommendedNextStep ?? opp.recommendedAction.immediateNextStep}
                    </p>
                  </div>

                  <button
                    onClick={() => onSelectOpportunity(opp)}
                    className="shrink-0 p-2 rounded-lg bg-slate-800/80 hover:bg-cyan-500/20 text-slate-300 hover:text-cyan-300 transition text-xs font-medium flex items-center gap-1"
                  >
                    Dossier <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* User Advantage Profile Card */}
        <div className="rounded-xl bg-[#0b0f17] border border-slate-800 p-5 space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                Personal Advantage Fit
              </span>
              <button
                onClick={() => onNavigateTab("profile")}
                className="text-xs text-cyan-400 hover:underline"
              >
                Edit Profile
              </button>
            </div>

            <div className="p-3 rounded-lg bg-[#0e141f] border border-slate-800 space-y-1.5">
              <div className="text-sm font-bold text-white">{profile.name}</div>
              <div className="text-xs text-cyan-300 font-medium">{profile.role}</div>
              <div className="text-[11px] text-slate-400 line-clamp-2">{profile.background}</div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded bg-[#0e141f] border border-slate-800">
                <span className="text-[10px] text-slate-400 uppercase block">Time Budget</span>
                <span className="font-bold text-white">{profile.availableHours}h / week</span>
              </div>
              <div className="p-2.5 rounded bg-[#0e141f] border border-slate-800">
                <span className="text-[10px] text-slate-400 uppercase block">Capital Band</span>
                <span className="font-bold text-white">{profile.capitalRange}</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] text-slate-400 uppercase font-medium">Work DNA Archetype</span>
              <div className="text-xs text-emerald-400 font-semibold bg-emerald-950/30 border border-emerald-800/40 px-2.5 py-1 rounded">
                {profile.workDNA.archetype} ({profile.workDNA.workStyle})
              </div>
            </div>
          </div>

          <button
            onClick={() => onNavigateTab("discover")}
            className="w-full py-2 px-3 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 transition text-center"
          >
            Rank Opportunities by My Fit →
          </button>
        </div>
      </div>

      {/* Recommended Opportunities Row */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-white tracking-tight">Top Ranked Opportunities</h2>
            <p className="text-xs text-slate-400">
              Evidence-scored independently from personal fit with explicit source provenance
            </p>
          </div>
          <button
            onClick={() => onNavigateTab("discover")}
            className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1"
          >
            Explore All ({opportunities.length}) <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {topOpportunities.map((opp) => {
            const isSaved = savedOpportunityIds.includes(opp.id);
            return (
              <div
                key={opp.id}
                className="group relative rounded-xl bg-[#0c1017] border border-slate-800 hover:border-cyan-500/40 p-5 flex flex-col justify-between transition-all duration-200 hover:shadow-lg hover:shadow-cyan-950/20"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-cyan-950/50 text-cyan-400 border border-cyan-800/40">
                        {opp.category}
                      </span>
                      <DataOriginBadge freshness={opp.freshnessStatus} isSampleData={opp.isSampleData} />
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onSaveOpportunity(opp.id);
                      }}
                      className={`p-1.5 rounded transition ${
                        isSaved ? "text-cyan-400 bg-cyan-950/60" : "text-slate-400 hover:text-white bg-slate-800/40"
                      }`}
                      title={isSaved ? "Saved in Tracker" : "Save Opportunity"}
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <h3 className="text-sm font-bold text-white group-hover:text-cyan-300 transition line-clamp-2">
                    {opp.title}
                  </h3>

                  <p className="text-xs text-slate-300 line-clamp-3 leading-relaxed">
                    {opp.summary}
                  </p>

                  <div className="flex flex-wrap gap-1.5">
                    <DeadlineBadge deadline={opp.deadline} isExpired={opp.isExpired} />
                    <SourceQualityBadge
                      tier={opp.sourceQualityIndicators?.tier}
                      evidenceQuality={opp.scores.evidenceQuality}
                    />
                  </div>

                  <ScoreDisplay scores={opp.scores} personalFit={opp.personalFit} />
                </div>

                <div className="pt-4 mt-4 border-t border-slate-800/80 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400 font-mono truncate">
                    {opp.sourceName ?? opp.organization ?? opp.timeHorizon}
                  </span>
                  <button
                    onClick={() => onSelectOpportunity(opp)}
                    className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 flex items-center gap-1 group-hover:translate-x-0.5 transition shrink-0"
                  >
                    View Dossier <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Featured Cross-Domain Intersection Spotlight */}
      {featuredIntersection && (
        <div className="rounded-xl bg-[#0b0f17] border border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Cross-Domain Intersection Lab
              </h3>
            </div>
            <button
              onClick={() => onNavigateTab("intersections")}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1"
            >
              Explore Combinations <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800/80 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-cyan-300">
              <span className="px-2.5 py-1 rounded bg-cyan-950/60 text-cyan-400 border border-cyan-800/40">
                {featuredIntersection.domainA}
              </span>
              <span className="text-slate-500">×</span>
              <span className="px-2.5 py-1 rounded bg-indigo-950/60 text-indigo-400 border border-indigo-800/40">
                {featuredIntersection.domainB}
              </span>
              <span className="text-slate-400 font-normal ml-auto font-mono text-[11px]">
                {featuredIntersection.evidenceTier ?? "Heuristic Model (DEMO)"}
              </span>
            </div>

            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
              <strong className="text-white">Unmet Need:</strong> {featuredIntersection.emergingUnmetNeed}
            </p>
          </div>
        </div>
      )}

      {/* Emerging Signals Row */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400" /> Current Market & Research Signals
          </h3>
          <button
            onClick={() => onNavigateTab("feed")}
            className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1"
          >
            Full Intelligence Feed ({signals.length}) <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {signals.slice(0, 4).map((sig) => (
            <div
              key={sig.id}
              className="p-4 rounded-lg bg-[#0c1017] border border-slate-800 hover:border-slate-700 transition space-y-2"
            >
              <div className="flex items-center justify-between text-[11px] gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-cyan-400 uppercase tracking-wider">{sig.domain}</span>
                  <DataOriginBadge freshness={sig.freshnessStatus} isSampleData={sig.isSampleData} />
                </div>
                <span className="font-mono text-slate-400">{sig.publishedAt}</span>
              </div>
              <h4 className="text-xs sm:text-sm font-bold text-white hover:text-cyan-300 transition">
                {sig.title}
              </h4>
              <p className="text-xs text-slate-300 line-clamp-2">{sig.summary}</p>
              <div className="pt-2 flex items-center justify-between text-[11px] text-slate-400 border-t border-slate-800/60">
                <span className="truncate max-w-[200px]">Source: {sig.sourceName}</span>
                <a
                  href={sig.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-cyan-400 hover:underline inline-flex items-center gap-1"
                >
                  Verify <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
