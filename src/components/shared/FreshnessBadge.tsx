"use client";

import React, { useState } from "react";
import type { DataFreshness, RemoteAvailability, SourceQualityTier } from "@/types";
import { Clock, Globe, Radio, ShieldCheck, AlertTriangle } from "lucide-react";

export function DataOriginBadge({
  freshness,
  isSampleData,
}: {
  freshness?: DataFreshness;
  isSampleData?: boolean;
}) {
  const effective: DataFreshness = isSampleData ? "demo" : freshness ?? "live";

  if (effective === "demo") {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/40">
        DEMO
      </span>
    );
  }
  if (effective === "expired") {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/40">
        EXPIRED
      </span>
    );
  }
  if (effective === "cached") {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/40">
        CACHED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">
      <Radio className="w-2.5 h-2.5" /> LIVE
    </span>
  );
}

export function DeadlineBadge({
  deadline,
  isExpired,
}: {
  deadline?: string | null;
  isExpired?: boolean;
}) {
  const [renderNowMs] = useState(() => Date.now());

  if (!deadline) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800/80 text-slate-400 border border-slate-700/80">
        <Clock className="w-2.5 h-2.5" /> Deadline Unknown
      </span>
    );
  }

  const deadlineMs = Date.parse(deadline);
  const daysLeft = Number.isNaN(deadlineMs)
    ? null
    : Math.ceil((deadlineMs - renderNowMs) / 86_400_000);

  if (isExpired || (daysLeft !== null && daysLeft < 0)) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-rose-950/60 text-rose-300 border border-rose-800/60">
        <AlertTriangle className="w-2.5 h-2.5" /> Expired ({deadline})
      </span>
    );
  }

  if (daysLeft !== null && daysLeft <= 14) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-amber-950/70 text-amber-300 border border-amber-700/60">
        <Clock className="w-2.5 h-2.5" /> {daysLeft}d left ({deadline})
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950/50 text-cyan-300 border border-cyan-800/50">
      <Clock className="w-2.5 h-2.5" /> Due {deadline}
    </span>
  );
}

export function SourceQualityBadge({
  tier,
  evidenceQuality,
}: {
  tier?: SourceQualityTier;
  evidenceQuality: number;
}) {
  const labelMap: Record<SourceQualityTier, string> = {
    primary_official: "Primary Official",
    verified_aggregator: "Verified Aggregator",
    community_signal: "Community Signal",
    demo_model: "Demo Model",
  };
  const label = tier ? labelMap[tier] : evidenceQuality >= 80 ? "High Rigor" : "Verified";

  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-[#0e141f] text-slate-300 border border-slate-700">
      <ShieldCheck className="w-2.5 h-2.5 text-cyan-400" />
      {label} ({evidenceQuality}/100)
    </span>
  );
}

export function RemoteBadge({ remote }: { remote?: RemoteAvailability }) {
  if (!remote || remote === "unknown") return null;
  const label = remote === "remote" ? "Remote" : remote === "hybrid" ? "Hybrid" : "Onsite";
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800/80 text-slate-300 border border-slate-700">
      <Globe className="w-2.5 h-2.5 text-sky-400" /> {label}
    </span>
  );
}
