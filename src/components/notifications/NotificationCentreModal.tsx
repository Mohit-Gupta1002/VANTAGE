"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Bell,
  CalendarClock,
  Check,
  Clock,
  Cpu,
  ExternalLink,
  Play,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import type {
  HybridRouteDecision,
  MonitoringScheduleConfig,
  MonitoringTopicKey,
  ProactiveBriefingReport,
  ScheduledJobRunRecord,
  TelemetryMetricSnapshot,
} from "@/types";
import { probeBrowserGeminiNano, type BrowserNanoProbeResult } from "@/lib/models/browserNano";

interface SchedulerApiSnapshot {
  config: MonitoringScheduleConfig;
  recentRuns: ScheduledJobRunRecord[];
  briefing: ProactiveBriefingReport;
}

const TOPIC_OPTIONS: Array<{ key: MonitoringTopicKey; label: string }> = [
  { key: "ai_engineering_internships", label: "AI Engineering Internships" },
  { key: "research_university", label: "Research & University Programmes" },
  { key: "fellowships", label: "Fellowships" },
  { key: "startup_grants", label: "Startup Grants & Incubators" },
  { key: "hackathons_events", label: "Hackathons & Developer Events" },
  { key: "emerging_tech", label: "Emerging Technology Opportunities" },
];

export function NotificationCentreModal({
  isOpen,
  onClose,
  onBriefingUpdated,
}: {
  isOpen: boolean;
  onClose: () => void;
  onBriefingUpdated?: (unreadCount: number) => void;
}) {
  const [tab, setTab] = useState<"alerts" | "schedule" | "telemetry">("alerts");
  const [snapshot, setSnapshot] = useState<SchedulerApiSnapshot | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryMetricSnapshot | null>(null);
  const [routeDecision, setRouteDecision] = useState<HybridRouteDecision | null>(null);
  const [nanoProbe, setNanoProbe] = useState<BrowserNanoProbeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [runningTick, setRunningTick] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch("/api/scheduler");
      if (res.ok) {
        const json = (await res.json()) as SchedulerApiSnapshot;
        setSnapshot(json);
        const unread = json.briefing.notifications.filter((n) => !n.read && !n.dismissed).length;
        onBriefingUpdated?.(unread);
      }
    } finally {
      setLoading(false);
    }
  }, [onBriefingUpdated]);

  const fetchTelemetry = useCallback(async () => {
    const nano = await probeBrowserGeminiNano();
    setNanoProbe(nano);
    const [healthOrMetrics, routerRes] = await Promise.all([
      fetch("/api/metrics"),
      fetch("/api/router", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskType: "cloud_synthesis",
          browserNanoAvailable: nano.supported,
        }),
      }),
    ]);
    if (healthOrMetrics.ok) {
      const m = (await healthOrMetrics.json()) as { telemetry?: TelemetryMetricSnapshot };
      if (m.telemetry) setTelemetry(m.telemetry);
    }
    if (routerRes.ok) {
      const r = (await routerRes.json()) as { decision?: HybridRouteDecision };
      if (r.decision) setRouteDecision(r.decision);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch("/api/scheduler")
      .then((res) => (res.ok ? (res.json() as Promise<SchedulerApiSnapshot>) : null))
      .then((json) => {
        if (!active || !json) return;
        setSnapshot(json);
        setLoading(false);
        const unread = json.briefing.notifications.filter((n) => !n.read && !n.dismissed).length;
        onBriefingUpdated?.(unread);
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    probeBrowserGeminiNano().then(async (nano) => {
      if (!active) return;
      setNanoProbe(nano);
      const [mRes, rRes] = await Promise.all([
        fetch("/api/metrics"),
        fetch("/api/router", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            taskType: "cloud_synthesis",
            browserNanoAvailable: nano.supported,
          }),
        }),
      ]);
      if (!active) return;
      if (mRes.ok) {
        const m = (await mRes.json()) as { telemetry?: TelemetryMetricSnapshot };
        if (m.telemetry) setTelemetry(m.telemetry);
      }
      if (rRes.ok) {
        const r = (await rRes.json()) as { decision?: HybridRouteDecision };
        if (r.decision) setRouteDecision(r.decision);
      }
    });

    return () => {
      active = false;
    };
  }, [isOpen, onBriefingUpdated]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const updateConfig = async (patch: Partial<MonitoringScheduleConfig>) => {
    setStatusMessage(null);
    const res = await fetch("/api/scheduler", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_config", ...patch }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setStatusMessage(err.error ?? "Unlock workstation to modify monitoring preferences.");
      return;
    }
    const json = (await res.json()) as SchedulerApiSnapshot;
    setSnapshot(json);
    setStatusMessage("Monitoring preferences updated.");
  };

  const runTickNow = async () => {
    setRunningTick(true);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/scheduler", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run_now" }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setStatusMessage(err.error ?? "Unlock workstation to trigger scheduled sync.");
        return;
      }
      await fetchSnapshot();
      await fetchTelemetry();
      setStatusMessage("Autonomous monitoring tick executed & briefing refreshed.");
    } finally {
      setRunningTick(false);
    }
  };

  const handleNotificationAction = async (
    notificationId: string,
    update: { read?: boolean; dismissed?: boolean }
  ) => {
    const res = await fetch("/api/scheduler", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notificationId, ...update }),
    });
    if (res.ok) {
      const json = (await res.json()) as SchedulerApiSnapshot;
      setSnapshot(json);
      const unread = json.briefing.notifications.filter((n) => !n.read && !n.dismissed).length;
      onBriefingUpdated?.(unread);
    } else {
      setStatusMessage("Unlock workstation to mark notifications read or dismissed.");
    }
  };

  const notifications = snapshot?.briefing.notifications ?? [];
  const cfg = snapshot?.config;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="notification-centre-title"
      data-testid="notification-centre-modal"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-[#090d14] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h2 id="notification-centre-title" className="text-base font-bold text-white flex items-center gap-2">
              <Bell className="w-4 h-4 text-cyan-400" />
              Proactive Intelligence & Autonomous Scheduler
            </h2>
            <p className="text-xs text-slate-400">
              Evidence-backed deadline alerts, eligibility diffs, monitoring schedules, and live operational telemetry.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close proactive briefing modal"
            className="p-1.5 rounded-lg bg-slate-800/80 text-slate-300 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div className="px-5 py-2.5 border-b border-slate-800 bg-[#070a10] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5" role="tablist" aria-label="Briefing sections">
            {[
              { id: "alerts" as const, label: `Alerts & Briefing (${notifications.length})` },
              { id: "schedule" as const, label: "Monitoring Schedule" },
              { id: "telemetry" as const, label: "Telemetry & Hybrid Router" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                  tab === item.id
                    ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                    : "text-slate-300 hover:bg-slate-800/70"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={runTickNow}
            disabled={runningTick}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold transition disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5" />
            {runningTick ? "Running Tick..." : "Run Monitoring Tick"}
          </button>
        </div>

        {statusMessage && (
          <div
            role="status"
            aria-live="polite"
            className="mx-5 mt-3 px-3 py-2 rounded-lg bg-slate-900 border border-cyan-500/30 text-xs text-cyan-200"
          >
            {statusMessage}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading && !snapshot ? (
            <div className="py-12 text-center text-xs text-slate-400">Loading proactive intelligence...</div>
          ) : tab === "alerts" && snapshot ? (
            <>
              {snapshot.briefing.dataOrigin === "demo_only" && (
                <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-500/40 text-xs text-amber-200">
                  DEMO corpus active — trigger Sync Live or Run Monitoring Tick to evaluate live ingested opportunities.
                </div>
              )}

              {/* KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-lg bg-[#0c1017] border border-slate-800">
                  <div className="text-[11px] text-slate-400">Approaching Deadlines</div>
                  <div className="text-lg font-bold text-amber-300">
                    {snapshot.briefing.approachingDeadlines.length}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#0c1017] border border-slate-800">
                  <div className="text-[11px] text-slate-400">Newly Discovered</div>
                  <div className="text-lg font-bold text-cyan-300">
                    {snapshot.briefing.newlyDiscovered.length}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#0c1017] border border-slate-800">
                  <div className="text-[11px] text-slate-400">Eligibility Updates</div>
                  <div className="text-lg font-bold text-rose-300">
                    {snapshot.briefing.changedEligibility.length}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#0c1017] border border-slate-800">
                  <div className="text-[11px] text-slate-400">External Dispatch</div>
                  <div className="text-xs font-mono text-emerald-300 mt-1">
                    {snapshot.briefing.externalDispatchStatus === "disabled_opt_in_required"
                      ? "Disabled (Opt-In Off)"
                      : snapshot.briefing.externalDispatchStatus}
                  </div>
                </div>
              </div>

              {/* In-App Notifications */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Actionable Notification Feed
                </h3>
                {notifications.length === 0 ? (
                  <p className="text-xs text-slate-400 p-4 rounded-lg bg-[#0c1017] border border-slate-800">
                    No active alerts right now. All monitored opportunities are up to date.
                  </p>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`p-3.5 rounded-lg border space-y-2 ${
                        n.read
                          ? "bg-[#0a0e15] border-slate-800/70 opacity-80"
                          : n.severity === "urgent"
                          ? "bg-rose-950/20 border-rose-500/40"
                          : "bg-[#0c1017] border-cyan-500/30"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300">
                              {n.category.replace(/_/g, " ")}
                            </span>
                            {n.daysUntilDeadline !== undefined && n.daysUntilDeadline !== null && (
                              <span className="text-[10px] font-mono text-amber-300 flex items-center gap-1">
                                <Clock className="w-3 h-3" /> {n.daysUntilDeadline}d left
                              </span>
                            )}
                          </div>
                          <h4 className="text-xs font-bold text-white">{n.title}</h4>
                          <p className="text-xs text-slate-300">{n.summary}</p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {!n.read && (
                            <button
                              type="button"
                              onClick={() => handleNotificationAction(n.id, { read: true })}
                              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 flex items-center gap-1"
                            >
                              <Check className="w-3 h-3" /> Read
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleNotificationAction(n.id, { dismissed: true })}
                            className="px-2 py-1 rounded bg-slate-800/80 hover:bg-rose-900/50 text-[11px] text-slate-300"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
                        <span className="flex items-center gap-1">
                          <Sparkles className="w-3 h-3 text-cyan-400" /> {n.recommendedAction}
                        </span>
                        {n.evidenceUrl && (
                          <a
                            href={n.evidenceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-cyan-400 hover:underline inline-flex items-center gap-1"
                          >
                            {n.evidenceSourceName} <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Personalized Top Fit Actions */}
              {snapshot.briefing.personalizedRecommendations.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Personalized Priority Actions
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {snapshot.briefing.personalizedRecommendations.slice(0, 4).map((rec) => (
                      <div key={rec.id} className="p-3 rounded-lg bg-[#0c1017] border border-slate-800 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white truncate">{rec.title}</span>
                          <span className="text-[11px] font-mono text-emerald-300 shrink-0">
                            Fit {rec.personalFitScore}%
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400">{rec.whyNow}</p>
                        <p className="text-[11px] text-cyan-300">Next: {rec.nextAction}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : tab === "schedule" && cfg ? (
            <div className="space-y-5">
              <div className="p-4 rounded-xl bg-[#0c1017] border border-slate-800 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-bold text-white flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-cyan-400" />
                    Autonomous Background Scheduler
                  </div>
                  <p className="text-xs text-slate-400">
                    Runs distributed-locked incremental source ingestion. Disabled state cleanly prevents background jobs.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => updateConfig({ enabled: !cfg.enabled })}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold border transition ${
                    cfg.enabled
                      ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                      : "bg-slate-800 border-slate-700 text-slate-300"
                  }`}
                >
                  {cfg.enabled ? "Scheduled Monitoring: ENABLED" : "Scheduled Monitoring: DISABLED"}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="p-3.5 rounded-xl bg-[#0c1017] border border-slate-800 space-y-2 block">
                  <span className="text-xs font-semibold text-slate-200 block">Sync Interval (Minutes)</span>
                  <select
                    value={cfg.intervalMinutes}
                    onChange={(e) => updateConfig({ intervalMinutes: Number(e.target.value) })}
                    className="w-full bg-[#080c13] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    <option value={60}>Every 60 minutes (Hourly)</option>
                    <option value={360}>Every 6 hours</option>
                    <option value={720}>Every 12 hours</option>
                    <option value={1440}>Every 24 hours (Daily)</option>
                  </select>
                </label>

                <label className="p-3.5 rounded-xl bg-[#0c1017] border border-slate-800 space-y-2 block">
                  <span className="text-xs font-semibold text-slate-200 block">Deadline Alert Window (Days)</span>
                  <select
                    value={cfg.deadlineAlertWindowDays}
                    onChange={(e) => updateConfig({ deadlineAlertWindowDays: Number(e.target.value) })}
                    className="w-full bg-[#080c13] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    <option value={7}>7 days ahead</option>
                    <option value={14}>14 days ahead</option>
                    <option value={30}>30 days ahead</option>
                  </select>
                </label>
              </div>

              <div className="p-4 rounded-xl bg-[#0c1017] border border-slate-800 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Monitored Opportunity Topics
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {TOPIC_OPTIONS.map((item) => {
                    const checked = Boolean(cfg.topics[item.key]);
                    return (
                      <label
                        key={item.key}
                        className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#080c13] border border-slate-800 cursor-pointer text-xs text-slate-200"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            updateConfig({
                              topics: {
                                ...cfg.topics,
                                [item.key]: !checked,
                              },
                            })
                          }
                          className="accent-cyan-400 w-4 h-4"
                        />
                        <span>{item.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#0c1017] border border-amber-500/30 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-amber-400" />
                    External Communications Guardrail (Strict Opt-In)
                  </div>
                  <button
                    type="button"
                    onClick={() => updateConfig({ externalAlertsOptIn: !cfg.externalAlertsOptIn })}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                      cfg.externalAlertsOptIn
                        ? "bg-amber-500/20 text-amber-200 border border-amber-500/50"
                        : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {cfg.externalAlertsOptIn ? "Opt-In Digest Enabled" : "Strictly In-App Only"}
                  </button>
                </div>
                <p className="text-[11px] text-slate-400">
                  VANTAGE never submits applications or sends external emails/webhooks without explicit opt-in and daily rate caps ({cfg.externalMaxPerDay}/day max).
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[#0c1017] border border-slate-800 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-cyan-400" /> Hybrid Edge-Cloud Model Router
                </h3>
                {routeDecision ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-2.5 rounded bg-[#080c13] border border-slate-800">
                      <span className="text-slate-400 block">Selected Backend</span>
                      <span className="font-mono font-bold text-cyan-300">{routeDecision.selectedBackend}</span>
                    </div>
                    <div className="p-2.5 rounded bg-[#080c13] border border-slate-800">
                      <span className="text-slate-400 block">Chrome Built-in Gemini Nano Probe</span>
                      <span className="font-mono text-slate-200">
                        {nanoProbe?.availability ?? "unavailable"} — {nanoProbe?.reason}
                      </span>
                    </div>
                    <div className="sm:col-span-2 text-[11px] text-slate-400">
                      {routeDecision.rationale}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">Inspecting model capabilities...</p>
                )}
              </div>

              <div className="p-4 rounded-xl bg-[#0c1017] border border-slate-800 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-emerald-400" /> Operational Telemetry & Spans
                </h3>
                {telemetry ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <div className="p-2.5 rounded bg-[#080c13] border border-slate-800">
                      <span className="text-[11px] text-slate-400 block">Storage / Cache</span>
                      <span className="font-mono text-white">{telemetry.storageBackend} / {telemetry.cacheBackend}</span>
                    </div>
                    <div className="p-2.5 rounded bg-[#080c13] border border-slate-800">
                      <span className="text-[11px] text-slate-400 block">Retrieval Avg Latency</span>
                      <span className="font-mono text-cyan-300">{telemetry.retrievalAvgLatencyMs} ms</span>
                    </div>
                    <div className="p-2.5 rounded bg-[#080c13] border border-slate-800">
                      <span className="text-[11px] text-slate-400 block">Cache Hit Rate</span>
                      <span className="font-mono text-emerald-300">{(telemetry.cacheHitRate * 100).toFixed(1)}%</span>
                    </div>
                    <div className="p-2.5 rounded bg-[#080c13] border border-slate-800">
                      <span className="text-[11px] text-slate-400 block">AI Spend Today</span>
                      <span className="font-mono text-slate-200">${telemetry.aiEstimatedUsdToday.toFixed(4)}</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    Unlock workstation to view authenticated operational telemetry & Prometheus metrics (/api/metrics).
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
