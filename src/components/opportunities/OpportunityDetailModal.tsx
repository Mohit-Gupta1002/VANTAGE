"use client";

import React, { useState } from "react";
import type { Opportunity, OpportunityStatus } from "@/types";
import { ScoreDisplay } from "../shared/ScoreDisplay";
import {
  DataOriginBadge,
  DeadlineBadge,
  RemoteBadge,
  SourceQualityBadge,
} from "../shared/FreshnessBadge";
import {
  X,
  ExternalLink,
  Bookmark,
  Globe,
  Layers,
  ShieldAlert,
  HelpCircle,
  TrendingUp,
  CheckCircle2,
  AlertTriangle,
  Info,
} from "lucide-react";

interface OpportunityDetailModalProps {
  opportunity: Opportunity | null;
  onClose: () => void;
  onSaveToTracker: (oppId: string, status: OpportunityStatus, notes?: string) => void;
  isSaved?: boolean;
}

type ModalTab = "overview" | "why" | "evidence" | "value" | "action" | "scoring";

export function OpportunityDetailModal({
  opportunity,
  onClose,
  onSaveToTracker,
  isSaved = false,
}: OpportunityDetailModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>("overview");
  const [showSaveSuccess, setShowSaveSuccess] = useState(false);

  if (!opportunity) return null;

  const handleSave = () => {
    onSaveToTracker(opportunity.id, "discovered", "");
    setShowSaveSuccess(true);
    setTimeout(() => setShowSaveSuccess(false), 2500);
  };

  const explanation = opportunity.personalFit?.explanation;
  const sourceUrl =
    opportunity.originalSourceUrl ?? opportunity.evidence.supportingSources[0]?.url;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[90vh] bg-[#0c1017] border border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="p-6 border-b border-slate-800/80 bg-[#0e141f] flex items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold tracking-wider uppercase px-2.5 py-0.5 rounded bg-cyan-950/60 text-cyan-400 border border-cyan-800/50">
                {opportunity.category}
              </span>
              <DataOriginBadge
                freshness={opportunity.freshnessStatus}
                isSampleData={opportunity.isSampleData}
              />
              <DeadlineBadge deadline={opportunity.deadline} isExpired={opportunity.isExpired} />
              <RemoteBadge remote={opportunity.remoteAvailability} />
              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-800/80 text-slate-400 flex items-center gap-1">
                <Globe className="w-3 h-3" /> {opportunity.geography}
              </span>
            </div>
            {opportunity.organization && (
              <div className="text-xs font-mono text-cyan-300">{opportunity.organization}</div>
            )}
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              {opportunity.title}
            </h2>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-lg bg-slate-800/50 text-slate-400 hover:text-white hover:bg-slate-800 transition"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Quick summary scores bar */}
        <div className="px-6 py-3 bg-[#090d14] border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <ScoreDisplay scores={opportunity.scores} personalFit={opportunity.personalFit} />

          <div className="flex items-center gap-2">
            {sourceUrl && (
              <a
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 transition"
              >
                Original Source <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <button
              onClick={handleSave}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                isSaved || showSaveSuccess
                  ? "bg-emerald-600/20 text-emerald-300 border border-emerald-500/40"
                  : "bg-cyan-600 hover:bg-cyan-500 text-black font-bold shadow-md hover:shadow-cyan-500/20"
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" />
              {showSaveSuccess ? "Saved to Tracker!" : isSaved ? "In Action Tracker" : "Save Opportunity"}
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-800 bg-[#0e141f] px-6 gap-2 overflow-x-auto text-xs font-medium">
          {(
            [
              { id: "overview", label: "Overview & Recommendation" },
              { id: "why", label: "Why It Matters" },
              { id: "evidence", label: "Evidence & Provenance" },
              { id: "value", label: "Eligibility & Fit" },
              { id: "action", label: "Execution Roadmap" },
              { id: "scoring", label: "Score Breakdown" },
            ] as Array<{ id: ModalTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`py-3 px-3 border-b-2 transition whitespace-nowrap ${
                activeTab === tab.id
                  ? "border-cyan-400 text-cyan-300 font-semibold"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1 text-sm leading-relaxed">
          {activeTab === "overview" && (
            <div className="space-y-6">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Summary & Scope
                </h4>
                <p className="text-slate-200 text-sm sm:text-base leading-relaxed bg-[#111723] p-4 rounded-lg border border-slate-800">
                  {opportunity.summary}
                </p>
              </div>

              {/* Recommendation Explanation Panel */}
              {explanation && (
                <div className="p-4 rounded-xl bg-[#0b1320] border border-cyan-900/50 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                      <Info className="w-4 h-4" /> Recommendation Explanation Panel
                    </h4>
                    <SourceQualityBadge
                      tier={opportunity.sourceQualityIndicators?.tier}
                      evidenceQuality={opportunity.scores.evidenceQuality}
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-[#080c13] border border-slate-800 space-y-1">
                      <span className="font-semibold text-cyan-400 uppercase block text-[10px]">
                        Why Relevant to You
                      </span>
                      <p className="text-slate-200">{explanation.whyRelevant}</p>
                    </div>

                    <div className="p-3 rounded-lg bg-[#080c13] border border-slate-800 space-y-1">
                      <span className="font-semibold text-amber-400 uppercase block text-[10px]">
                        Why Attention Now
                      </span>
                      <p className="text-slate-200">{explanation.whyNow}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-[#080c13] border border-emerald-900/40 space-y-1.5">
                      <span className="font-semibold text-emerald-400 uppercase block text-[10px]">
                        Eligibility Satisfied
                      </span>
                      {explanation.eligibilitySatisfied.length === 0 ? (
                        <p className="text-slate-400">None automatically confirmed.</p>
                      ) : (
                        <ul className="space-y-1 text-slate-300">
                          {explanation.eligibilitySatisfied.map((item, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="p-3 rounded-lg bg-[#080c13] border border-amber-900/40 space-y-1.5">
                      <span className="font-semibold text-amber-400 uppercase block text-[10px]">
                        Eligibility Unknown (Verify Before Applying)
                      </span>
                      {explanation.eligibilityUnknown.length === 0 ? (
                        <p className="text-slate-400">All listed requirements evaluated.</p>
                      ) : (
                        <ul className="space-y-1 text-slate-300">
                          {explanation.eligibilityUnknown.map((item, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <HelpCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-cyan-950/20 border border-cyan-800/40 text-xs">
                    <span className="font-semibold text-cyan-300 uppercase block text-[10px] mb-0.5">
                      Recommended Next Step
                    </span>
                    <p className="text-white font-medium">{explanation.nextAction}</p>
                  </div>

                  <p className="text-[11px] font-mono text-slate-400">{explanation.scoringBreakdownNote}</p>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800 space-y-2">
                  <span className="text-xs text-slate-400 uppercase tracking-wider font-medium flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-cyan-400" /> Domains & Tags
                  </span>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {opportunity.domains.map((d) => (
                      <span key={d} className="px-2.5 py-1 rounded text-xs bg-slate-800 text-slate-200 border border-slate-700">
                        {d}
                      </span>
                    ))}
                    {(opportunity.domainTags ?? []).slice(0, 5).map((tag) => (
                      <span key={tag} className="px-2 py-1 rounded text-[11px] bg-[#080c13] text-slate-400 border border-slate-800">
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800 space-y-2 text-xs">
                  <span className="text-xs text-slate-400 uppercase tracking-wider font-medium flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-emerald-400" /> Provenance & Verification
                  </span>
                  <div className="space-y-1 text-slate-300 font-mono text-[11px]">
                    <div>Source: {opportunity.sourceName ?? "Curated"}</div>
                    <div>Published: {opportunity.publishedAt ?? "Unknown"}</div>
                    <div>Retrieved: {opportunity.retrievedAt ? opportunity.retrievedAt.slice(0, 10) : "Static seed"}</div>
                    <div>Evidence Rigor: {opportunity.evidence.confidenceLevel}</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === "why" && (
            <div className="space-y-5">
              <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-cyan-400 mb-1.5">
                  1. Underlying Change
                </h4>
                <p className="text-slate-200">{opportunity.whyItMatters.underlyingChange}</p>
              </div>
              <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-sky-400 mb-1.5">
                  2. Context
                </h4>
                <p className="text-slate-300">{opportunity.whyItMatters.historicalContext}</p>
              </div>
              <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  3. Supporting Excerpts & Signals
                </h4>
                <ul className="space-y-2">
                  {opportunity.whyItMatters.currentSignals.map((sig, i) => (
                    <li
                      key={i}
                      className="text-xs text-slate-300 flex items-start gap-2 bg-[#090d14] p-2.5 rounded border border-slate-800/80"
                    >
                      <span className="text-cyan-400 font-mono text-[11px] font-bold">#{i + 1}</span>
                      <span>{sig}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-indigo-400 mb-1.5">
                  4. Implications & Window
                </h4>
                <p className="text-slate-300">{opportunity.whyItMatters.futureImplications}</p>
              </div>
            </div>
          )}

          {activeTab === "evidence" && (
            <div className="space-y-5">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
                  Supporting Sources & Citations
                </h4>
                {opportunity.evidence.supportingSources.length === 0 ? (
                  <div className="p-3 bg-amber-950/20 border border-amber-600/30 rounded text-amber-300 text-xs">
                    No verified primary citations provided. Treat as speculative.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {opportunity.evidence.supportingSources.map((src, i) => (
                      <div key={i} className="p-3 rounded-lg bg-[#0e141f] border border-slate-800 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-cyan-300">{src.publisher}</span>
                          <span className="text-[11px] font-mono text-slate-400">{src.date}</span>
                        </div>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-slate-200 hover:text-cyan-400 inline-flex items-center gap-1 font-medium transition"
                        >
                          {src.title} <ExternalLink className="w-3 h-3" />
                        </a>
                        {src.quote && (
                          <blockquote className="text-[11px] text-slate-400 italic border-l-2 border-slate-700 pl-2 mt-1">
                            &ldquo;{src.quote}&rdquo;
                          </blockquote>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-rose-400 mb-2 flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-400" /> Counter-Evidence & Risks
                </h4>
                <ul className="space-y-1.5">
                  {opportunity.evidence.counterEvidence.map((ce, i) => (
                    <li key={i} className="text-xs text-slate-300 bg-rose-950/10 border border-rose-900/30 p-2.5 rounded">
                      {ce}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-lg bg-[#0e141f] border border-slate-800">
                  <h5 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <HelpCircle className="w-3.5 h-3.5 text-amber-400" /> Key Assumptions
                  </h5>
                  <ul className="space-y-1.5 text-xs text-slate-400">
                    {opportunity.evidence.assumptions.map((asm, i) => (
                      <li key={i}>• {asm}</li>
                    ))}
                  </ul>
                </div>

                <div className="p-3.5 rounded-lg bg-[#0e141f] border border-slate-800">
                  <h5 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-slate-400" /> Known Data Gaps
                  </h5>
                  <ul className="space-y-1.5 text-xs text-slate-400">
                    {opportunity.evidence.dataGaps.map((dg, i) => (
                      <li key={i}>• {dg}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {activeTab === "value" && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-lg bg-[#0e141f] border border-slate-800">
                  <h5 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
                    Required Skills & Resources
                  </h5>
                  <ul className="space-y-1 text-xs text-slate-400">
                    {opportunity.valueCapture.requiredSkillsAndResources.map((item, i) => (
                      <li key={i}>• {item}</li>
                    ))}
                  </ul>
                </div>

                <div className="p-3.5 rounded-lg bg-[#0e141f] border border-slate-800">
                  <h5 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
                    Stated Eligibility & Barriers
                  </h5>
                  <ul className="space-y-1 text-xs text-slate-400">
                    {opportunity.valueCapture.potentialBarriers.map((item, i) => (
                      <li key={i}>• {item}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {opportunity.personalFit && (
                <div className="p-4 rounded-lg bg-[#0b1320] border border-cyan-900/40 space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
                    Personal Fit Breakdown
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-emerald-400 font-semibold block mb-1">Advantages Possessed:</span>
                      <ul className="space-y-1 text-slate-300">
                        {opportunity.personalFit.advantagesPossessed.map((adv, i) => (
                          <li key={i}>✓ {adv}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <span className="text-amber-400 font-semibold block mb-1">Gaps or Risks:</span>
                      <ul className="space-y-1 text-slate-300">
                        {opportunity.personalFit.skillGaps.map((sg, i) => (
                          <li key={i}>⚠ {sg}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === "action" && (
            <div className="space-y-5">
              <div className="p-4 rounded-lg bg-cyan-950/20 border border-cyan-800/40">
                <span className="text-xs font-semibold uppercase tracking-wider text-cyan-400 block mb-1">
                  Immediate Next Step
                </span>
                <p className="text-sm font-medium text-white">
                  {opportunity.recommendedAction.immediateNextStep}
                </p>
              </div>

              <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-sky-400 mb-2">
                  7-Day Validation Plan
                </h4>
                <ol className="space-y-2">
                  {opportunity.recommendedAction.sevenDayValidationPlan.map((step, i) => (
                    <li
                      key={i}
                      className="text-xs text-slate-300 flex items-start gap-2 bg-[#090d14] p-2.5 rounded border border-slate-800/80"
                    >
                      <span className="font-mono text-cyan-400 font-bold shrink-0">{i + 1}.</span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="p-4 rounded-lg bg-[#0e141f] border border-slate-800">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-indigo-400 mb-2">
                  30-Day Execution Roadmap
                </h4>
                <ul className="space-y-2">
                  {opportunity.recommendedAction.thirtyDayExecutionPlan.map((step, i) => (
                    <li
                      key={i}
                      className="text-xs text-slate-300 flex items-start gap-2 bg-[#090d14] p-2.5 rounded border border-slate-800/80"
                    >
                      <span className="text-indigo-400 font-bold shrink-0">→</span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {activeTab === "scoring" && (
            <div className="space-y-4">
              <ScoreDisplay scores={opportunity.scores} personalFit={opportunity.personalFit} showDetails={true} />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800 bg-[#0e141f] flex items-center justify-between gap-4">
          <div className="text-xs text-slate-400">
            ID: <span className="font-mono text-slate-300">{opportunity.id}</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 transition"
            >
              Close
            </button>
            <button
              onClick={handleSave}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-black transition"
            >
              {isSaved ? "Update Saved Tracker" : "Save to My Opportunities"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
