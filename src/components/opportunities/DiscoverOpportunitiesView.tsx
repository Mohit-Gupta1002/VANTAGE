"use client";

import React, { useState, useMemo } from "react";
import type { DataFreshness, DomainType, Opportunity, RemoteAvailability, UserProfile } from "@/types";
import { DOMAINS_LIST } from "@/lib/data/domains";
import { ScoreDisplay } from "../shared/ScoreDisplay";
import {
  DataOriginBadge,
  DeadlineBadge,
  RemoteBadge,
  SourceQualityBadge,
} from "../shared/FreshnessBadge";
import {
  Compass,
  Search,
  Bookmark,
  ChevronRight,
  Globe,
  ExternalLink,
  Info,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";

interface DiscoverOpportunitiesViewProps {
  opportunities: Opportunity[];
  profile: UserProfile;
  isLoading?: boolean;
  errorMessage?: string | null;
  onTriggerSync?: () => void;
  onSelectOpportunity: (opp: Opportunity) => void;
  onSaveOpportunity: (oppId: string) => void;
  savedOpportunityIds: string[];
}

export function DiscoverOpportunitiesView({
  opportunities,
  isLoading = false,
  errorMessage = null,
  onTriggerSync,
  onSelectOpportunity,
  onSaveOpportunity,
  savedOpportunityIds,
}: DiscoverOpportunitiesViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [selectedDomain, setSelectedDomain] = useState<string>("All");
  const [selectedFreshness, setSelectedFreshness] = useState<"active" | DataFreshness | "all">("active");
  const [selectedRemote, setSelectedRemote] = useState<RemoteAvailability | "All">("All");
  const [geoFilter, setGeoFilter] = useState<string>("All");
  const [sortBy, setSortBy] = useState<"opportunityScore" | "personalFitScore">("personalFitScore");

  const categories = [
    "All",
    "Competitions & Grants",
    "Career & Skill",
    "Startup & Business",
    "Research & Innovation",
    "Emerging Industries & Gaps",
    "Investment Themes",
  ];

  const filtered = useMemo(() => {
    return opportunities
      .filter((opp) => {
        const q = searchQuery.toLowerCase().trim();
        const matchesSearch =
          q === "" ||
          opp.title.toLowerCase().includes(q) ||
          opp.summary.toLowerCase().includes(q) ||
          (opp.organization ?? "").toLowerCase().includes(q) ||
          opp.domains.some((d) => d.toLowerCase().includes(q)) ||
          (opp.domainTags ?? []).some((t) => t.toLowerCase().includes(q));

        const matchesCat = selectedCategory === "All" || opp.category === selectedCategory;
        const matchesDom =
          selectedDomain === "All" || opp.domains.includes(selectedDomain as DomainType);

        const effFreshness: DataFreshness = opp.isSampleData
          ? "demo"
          : opp.isExpired
          ? "expired"
          : opp.freshnessStatus ?? "live";

        const matchesFreshness =
          selectedFreshness === "all"
            ? true
            : selectedFreshness === "active"
            ? effFreshness !== "expired"
            : effFreshness === selectedFreshness;

        const matchesRemote =
          selectedRemote === "All" || (opp.remoteAvailability ?? "unknown") === selectedRemote;

        const matchesGeo =
          geoFilter === "All" ||
          opp.geography.toLowerCase().includes(geoFilter.toLowerCase()) ||
          (geoFilter === "India" &&
            (opp.geography.toLowerCase().includes("bengaluru") ||
              opp.geography.toLowerCase().includes("bangalore") ||
              opp.geography.toLowerCase().includes("india")));

        return matchesSearch && matchesCat && matchesDom && matchesFreshness && matchesRemote && matchesGeo;
      })
      .sort((a, b) => {
        if (sortBy === "personalFitScore") {
          return (b.personalFit?.personalFitScore || 0) - (a.personalFit?.personalFitScore || 0);
        }
        return b.scores.totalOpportunityScore - a.scores.totalOpportunityScore;
      });
  }, [
    opportunities,
    searchQuery,
    selectedCategory,
    selectedDomain,
    selectedFreshness,
    selectedRemote,
    geoFilter,
    sortBy,
  ]);

  const resetFilters = () => {
    setSearchQuery("");
    setSelectedCategory("All");
    setSelectedDomain("All");
    setSelectedFreshness("active");
    setSelectedRemote("All");
    setGeoFilter("All");
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Compass className="w-6 h-6 text-cyan-400" /> Opportunity Discovery Engine
          </h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Ranked by deterministic quality weights and personal fit with transparent source provenance.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs shrink-0">
          <span className="text-slate-400 font-medium">Rank by:</span>
          <div className="flex rounded-lg bg-[#0b0f17] border border-slate-700 p-0.5">
            <button
              onClick={() => setSortBy("personalFitScore")}
              className={`px-3 py-1 rounded-md transition ${
                sortBy === "personalFitScore"
                  ? "bg-cyan-500 text-black font-bold shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Personal Fit
            </button>
            <button
              onClick={() => setSortBy("opportunityScore")}
              className={`px-3 py-1 rounded-md transition ${
                sortBy === "opportunityScore"
                  ? "bg-cyan-500 text-black font-bold shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Quality Score
            </button>
          </div>
        </div>
      </div>

      {errorMessage && (
        <div className="p-3.5 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          {onTriggerSync && (
            <button
              onClick={onTriggerSync}
              className="px-3 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 font-semibold shrink-0"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Categories Toolbar */}
      <div className="flex gap-2 overflow-x-auto pb-1 text-xs font-medium">
        {categories.map((cat) => (
          <button
            key={cat}
            onClick={() => setSelectedCategory(cat)}
            className={`px-3.5 py-2 rounded-lg border whitespace-nowrap transition ${
              selectedCategory === cat
                ? "bg-cyan-950/60 border-cyan-500 text-cyan-300 font-bold"
                : "bg-[#0c1017] border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Filter Row */}
      <div className="p-4 rounded-xl bg-[#0b0f17] border border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search title, org, tags..."
            className="w-full pl-9 pr-3 py-1.5 bg-[#080c13] border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
          />
        </div>

        <select
          value={selectedDomain}
          onChange={(e) => setSelectedDomain(e.target.value)}
          className="w-full bg-[#080c13] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
        >
          <option value="All">All Domains</option>
          {DOMAINS_LIST.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <select
          value={selectedFreshness}
          onChange={(e) => setSelectedFreshness(e.target.value as "active" | DataFreshness | "all")}
          className="w-full bg-[#080c13] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
        >
          <option value="active">Active (Exclude Expired)</option>
          <option value="live">Live Only</option>
          <option value="cached">Cached</option>
          <option value="expired">Expired Only</option>
          <option value="demo">Demo Only</option>
          <option value="all">All Freshness States</option>
        </select>

        <div className="grid grid-cols-2 gap-2">
          <select
            value={selectedRemote}
            onChange={(e) => setSelectedRemote(e.target.value as RemoteAvailability | "All")}
            className="w-full bg-[#080c13] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="All">Any Mode</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">Onsite</option>
          </select>

          <select
            value={geoFilter}
            onChange={(e) => setGeoFilter(e.target.value)}
            className="w-full bg-[#080c13] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="All">All Geo</option>
            <option value="India">India / Bengaluru</option>
            <option value="Global">Global / Online</option>
            <option value="United States">United States</option>
            <option value="Europe">Europe</option>
          </select>
        </div>
      </div>

      {/* Results Count */}
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>
          Showing <strong className="text-white">{filtered.length}</strong> of {opportunities.length} opportunities
        </span>
        {(searchQuery || selectedCategory !== "All" || selectedDomain !== "All" || selectedFreshness !== "active" || selectedRemote !== "All" || geoFilter !== "All") && (
          <button onClick={resetFilters} className="text-cyan-400 hover:underline">
            Reset Filters
          </button>
        )}
      </div>

      {/* Loading / Empty / Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-72 rounded-xl bg-[#0c1017] border border-slate-800 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="p-12 text-center rounded-xl bg-[#0b0f17] border border-slate-800 space-y-3">
          <Info className="w-8 h-8 text-slate-500 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-300">No opportunities match current filters</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Try resetting filters, switching freshness to include expired or demo items, or triggering a live source sync.
          </p>
          <div className="flex items-center justify-center gap-3 pt-1">
            <button
              onClick={resetFilters}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
            >
              Reset Filters
            </button>
            {onTriggerSync && (
              <button
                onClick={onTriggerSync}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-xs font-bold text-black inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Sync Live Sources
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((opp) => {
            const isSaved = savedOpportunityIds.includes(opp.id);
            const sourceUrl = opp.originalSourceUrl ?? opp.evidence.supportingSources[0]?.url;
            return (
              <div
                key={opp.id}
                className={`group relative rounded-xl bg-[#0c1017] border p-5 flex flex-col justify-between transition-all duration-200 hover:shadow-xl hover:shadow-cyan-950/20 ${
                  opp.isExpired
                    ? "border-rose-900/40 opacity-85"
                    : "border-slate-800 hover:border-cyan-500/40"
                }`}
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
                      className={`p-1.5 rounded transition shrink-0 ${
                        isSaved ? "text-cyan-400 bg-cyan-950/60" : "text-slate-400 hover:text-white bg-slate-800/40"
                      }`}
                      title={isSaved ? "Saved in Tracker" : "Save Opportunity"}
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div>
                    {opp.organization && (
                      <div className="text-[11px] font-mono text-slate-400 truncate mb-0.5">
                        {opp.organization}
                      </div>
                    )}
                    <h3 className="text-base font-bold text-white group-hover:text-cyan-300 transition line-clamp-2">
                      {opp.title}
                    </h3>
                  </div>

                  <p className="text-xs text-slate-300 line-clamp-3 leading-relaxed">
                    {opp.summary}
                  </p>

                  {/* Provenance, Deadline & Remote Badges */}
                  <div className="flex flex-wrap gap-1.5">
                    <DeadlineBadge deadline={opp.deadline} isExpired={opp.isExpired} />
                    <RemoteBadge remote={opp.remoteAvailability} />
                    <SourceQualityBadge
                      tier={opp.sourceQualityIndicators?.tier}
                      evidenceQuality={opp.scores.evidenceQuality}
                    />
                  </div>

                  {/* Quick Explanation Snippet */}
                  {opp.personalFit?.explanation && (
                    <div className="p-2.5 rounded-lg bg-[#080c13] border border-slate-800/80 text-[11px] text-slate-300 line-clamp-2">
                      <strong className="text-cyan-400">Why it fits:</strong>{" "}
                      {opp.personalFit.explanation.whyRelevant}
                    </div>
                  )}

                  <ScoreDisplay scores={opp.scores} personalFit={opp.personalFit} />
                </div>

                <div className="pt-4 mt-4 border-t border-slate-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] text-slate-400 flex items-center gap-1 truncate">
                      <Globe className="w-3 h-3 shrink-0" /> {opp.geography}
                    </span>
                    {sourceUrl && (
                      <a
                        href={sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="text-cyan-400 hover:text-cyan-300 shrink-0"
                        title={`Source: ${opp.sourceName ?? "Original Link"}`}
                      >
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  <button
                    onClick={() => onSelectOpportunity(opp)}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-cyan-500 hover:text-black text-cyan-300 transition flex items-center gap-1 shrink-0"
                  >
                    Dossier <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
