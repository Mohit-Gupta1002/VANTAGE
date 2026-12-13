import crypto from "node:crypto";
import type {
  EligibilityDiffItem,
  InAppNotification,
  IntelligenceSignal,
  MonitoringScheduleConfig,
  Opportunity,
  ProactiveBriefingReport,
  SourceHealthRecord,
  UserProfile,
} from "../../types/index";
import { calculatePersonalFit } from "../scoring";
import { matchesEnabledTopics } from "./topics";

export function detectEligibilityChanges(
  beforeOpps: Opportunity[],
  afterOpps: Opportunity[],
  detectedAt: string
): EligibilityDiffItem[] {
  const prevById = new Map(beforeOpps.map((o) => [o.id, o]));
  const diffs: EligibilityDiffItem[] = [];

  for (const cur of afterOpps) {
    const prev = prevById.get(cur.id);
    if (!prev) continue;
    const prevCrit = (prev.eligibilityCriteria ?? []).map((s) => s.trim()).filter(Boolean);
    const curCrit = (cur.eligibilityCriteria ?? []).map((s) => s.trim()).filter(Boolean);
    const prevSig = prevCrit.join("|").toLowerCase();
    const curSig = curCrit.join("|").toLowerCase();
    if (prevSig !== curSig && (prevCrit.length > 0 || curCrit.length > 0)) {
      diffs.push({
        opportunityId: cur.id,
        title: cur.title,
        sourceName: cur.sourceName ?? "Live Source",
        sourceUrl: cur.originalSourceUrl ?? "",
        previousCriteria: prevCrit,
        currentCriteria: curCrit,
        detectedAt,
      });
    }
  }

  return diffs;
}

export function buildProactiveBriefing(params: {
  opportunities: Opportunity[];
  signals: IntelligenceSignal[];
  sourceHealth: SourceHealthRecord[];
  userProfile: UserProfile;
  config: MonitoringScheduleConfig;
  recentEligibilityDiffs?: EligibilityDiffItem[];
  newlyDiscoveredIds?: Set<string>;
  existingNotifications?: InAppNotification[];
  nowIso?: string;
}): ProactiveBriefingReport {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const cutoffRecentMs = nowMs - 48 * 3_600_000;

  const liveOpps = params.opportunities.filter((o) => !o.isSampleData && !o.isExpired);
  const hasLive = liveOpps.length > 0;
  const activePool = hasLive ? liveOpps : params.opportunities.filter((o) => !o.isExpired);

  // 1. Newly discovered matching enabled monitoring topics
  const newlyDiscovered = activePool
    .filter((o) => {
      const topicMatch = matchesEnabledTopics(o, params.config.topics);
      if (!topicMatch.matched) return false;
      if (params.newlyDiscoveredIds && params.newlyDiscoveredIds.has(o.id)) return true;
      const retMs = o.retrievedAt ? Date.parse(o.retrievedAt) : NaN;
      return !Number.isNaN(retMs) && retMs >= cutoffRecentMs;
    })
    .slice(0, 8)
    .map((o) => ({
      id: o.id,
      title: o.title,
      category: o.category,
      sourceName: o.sourceName ?? "VANTAGE",
      url: o.originalSourceUrl ?? "",
      topicMatched: matchesEnabledTopics(o, params.config.topics).topic,
      retrievedAt: o.retrievedAt ?? nowIso,
    }));

  // 2. Approaching deadlines within configured window
  const windowMs = Math.max(1, params.config.deadlineAlertWindowDays) * 86_400_000;
  const approachingDeadlines = activePool
    .map((o) => {
      if (!o.deadline) return null;
      const dMs = Date.parse(o.deadline);
      if (Number.isNaN(dMs) || dMs <= nowMs || dMs > nowMs + windowMs) return null;
      const daysRemaining = Math.max(0, Math.ceil((dMs - nowMs) / 86_400_000));
      const fit = calculatePersonalFit(o, params.userProfile);
      return {
        id: o.id,
        title: o.title,
        deadline: o.deadline,
        daysRemaining,
        sourceName: o.sourceName ?? "VANTAGE",
        url: o.originalSourceUrl ?? "",
        personalFitScore: fit.personalFitScore,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => a.daysRemaining - b.daysRemaining)
    .slice(0, 8);

  // 3. Source updates
  const sourceUpdates = params.sourceHealth.map((s) => ({
    sourceId: s.sourceId,
    sourceName: s.name,
    status: s.status,
    lastSyncedAt: s.lastSuccessAt ?? s.lastAttemptAt ?? nowIso,
    recordsFetched: s.itemsFetched,
    lastError: s.lastError,
  }));

  // 4. Emerging research signals (high evidence live signals)
  const emergingResearch = params.signals
    .filter((s) => !s.isSampleData || !hasLive)
    .sort((a, b) => b.evidenceQuality - a.evidenceQuality)
    .slice(0, 5)
    .map((s) => ({
      id: s.id,
      title: s.title,
      sourceName: s.sourceName,
      url: s.sourceUrl,
      publishedAt: s.publishedAt,
      evidenceQuality: s.evidenceQuality,
    }));

  // 5. Personalized top fit recommendations with evidence-backed next action
  const personalizedRecommendations = activePool
    .filter((o) => matchesEnabledTopics(o, params.config.topics).matched)
    .map((o) => {
      const fit = calculatePersonalFit(o, params.userProfile);
      return {
        id: o.id,
        title: o.title,
        totalScore: o.scores.totalOpportunityScore,
        personalFitScore: fit.personalFitScore,
        whyNow: fit.explanation?.whyNow ?? "Active opportunity matching your monitored topics.",
        nextAction: fit.explanation?.nextAction ?? o.recommendedAction.immediateNextStep,
        url: o.originalSourceUrl ?? "",
      };
    })
    .sort((a, b) => b.personalFitScore + b.totalScore - (a.personalFitScore + a.totalScore))
    .slice(0, 5);

  const changedEligibility = params.recentEligibilityDiffs ?? [];

  // 6. Synthesize In-App Notification feed preserving existing read/dismissed flags and enforcing unique IDs
  const priorStateById = new Map((params.existingNotifications ?? []).map((n) => [n.id, n]));
  const seenNotifIds = new Set<string>();
  const notifications: InAppNotification[] = [];

  const pushNotif = (draft: Omit<InAppNotification, "read" | "dismissed">) => {
    if (seenNotifIds.has(draft.id)) return;
    seenNotifIds.add(draft.id);
    const prev = priorStateById.get(draft.id);
    if (prev?.dismissed) return;
    notifications.push({
      ...draft,
      read: prev?.read ?? false,
      dismissed: false,
    });
  };

  for (const d of approachingDeadlines.slice(0, 4)) {
    const nid = `notif-deadline-${crypto.createHash("sha256").update(`${d.id}:${d.deadline}`).digest("hex").slice(0, 10)}`;
    pushNotif({
      id: nid,
      category: "approaching_deadline",
      severity: d.daysRemaining <= 3 ? "urgent" : "actionable",
      title: `Deadline in ${d.daysRemaining}d: ${d.title}`,
      summary: `Official close date ${d.deadline} (${d.personalFitScore}% profile fit).`,
      evidenceSourceName: d.sourceName,
      evidenceUrl: d.url,
      recommendedAction: "Review eligibility requirements and verify dossier before closing window.",
      opportunityId: d.id,
      deadline: d.deadline,
      daysUntilDeadline: d.daysRemaining,
      createdAt: nowIso,
    });
  }

  for (const diff of changedEligibility.slice(0, 3)) {
    const nid = `notif-elig-${crypto.createHash("sha256").update(`${diff.opportunityId}:${diff.currentCriteria.join(",")}`).digest("hex").slice(0, 10)}`;
    pushNotif({
      id: nid,
      category: "changed_eligibility",
      severity: "urgent",
      title: `Eligibility updated: ${diff.title}`,
      summary: `Requirements changed from "${diff.previousCriteria.join("; ") || "Unspecified"}" to "${diff.currentCriteria.join("; ") || "Unspecified"}".`,
      evidenceSourceName: diff.sourceName,
      evidenceUrl: diff.sourceUrl,
      recommendedAction: "Re-evaluate fit against updated eligibility criteria before applying.",
      opportunityId: diff.opportunityId,
      createdAt: diff.detectedAt,
    });
  }

  for (const rec of newlyDiscovered.slice(0, 4)) {
    const nid = `notif-new-${crypto.createHash("sha256").update(rec.id).digest("hex").slice(0, 10)}`;
    pushNotif({
      id: nid,
      category: "new_opportunity",
      severity: "actionable",
      title: `New live opportunity: ${rec.title}`,
      summary: `Ingested from ${rec.sourceName} matching topic '${rec.topicMatched}'.`,
      evidenceSourceName: rec.sourceName,
      evidenceUrl: rec.url,
      recommendedAction: "Inspect official source link and run personal fit evaluation.",
      opportunityId: rec.id,
      createdAt: rec.retrievedAt,
    });
  }

  for (const res of emergingResearch.slice(0, 2)) {
    const nid = `notif-res-${crypto.createHash("sha256").update(res.id).digest("hex").slice(0, 10)}`;
    pushNotif({
      id: nid,
      category: "emerging_research",
      severity: "info",
      title: `Emerging research signal: ${res.title}`,
      summary: `Indexed from ${res.sourceName} (evidence quality ${res.evidenceQuality}/100).`,
      evidenceSourceName: res.sourceName,
      evidenceUrl: res.url,
      recommendedAction: "Explore cross-domain connections in Graph RAG.",
      createdAt: res.publishedAt,
    });
  }

  const externalDispatchStatus: ProactiveBriefingReport["externalDispatchStatus"] =
    !params.config.externalAlertsOptIn || params.config.externalChannel === "none"
      ? "disabled_opt_in_required"
      : !params.config.externalTargetUrl?.startsWith("https://")
      ? "skipped_no_verified_target"
      : "ready_opt_in_digest_only";

  return {
    generatedAt: nowIso,
    dataOrigin: hasLive ? "live_and_cached" : "demo_only",
    scheduleEnabled: params.config.enabled,
    newlyDiscovered,
    approachingDeadlines,
    changedEligibility,
    sourceUpdates,
    emergingResearch,
    personalizedRecommendations,
    notifications,
    externalDispatchStatus,
  };
}
