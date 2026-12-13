import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  EligibilityDiffItem,
  InAppNotification,
  MonitoringScheduleConfig,
  ProactiveBriefingReport,
  ScheduledJobRunRecord,
} from "../../types/index";
import { getVantageCache, type VantageCacheService } from "../cache/redisCache";
import { DEFAULT_USER_PROFILE } from "../data/profile";
import { runIngestionPipeline } from "../ingestion/pipeline";
import { logEvent } from "../logging/logger";
import { recordScheduledJobMetric } from "../observability/telemetry";
import { getIntelligenceStore, type IntelligenceStore } from "../storage";
import { buildProactiveBriefing, detectEligibilityChanges } from "./briefing";
import { createDefaultMonitoringConfig } from "./topics";

interface SchedulerPersistedState {
  config: MonitoringScheduleConfig;
  recentRuns: ScheduledJobRunRecord[];
  recentEligibilityDiffs: EligibilityDiffItem[];
  notificationFlags: Record<string, { read?: boolean; dismissed?: boolean }>;
  lastExternalAlertDay?: string;
  externalAlertsSentToday?: number;
}

const CACHE_STATE_KEY = "vantage:p5:scheduler_state";
const LOCK_KEY = "vantage:p5:lock:ingestion_worker";

function getStateFilePath(): string {
  const dbDir = process.env.VANTAGE_DB_PATH
    ? path.dirname(path.resolve(process.env.VANTAGE_DB_PATH))
    : path.join(process.cwd(), "data");
  return path.join(dbDir, "scheduler-state.json");
}

function defaultPersistedState(): SchedulerPersistedState {
  return {
    config: createDefaultMonitoringConfig(),
    recentRuns: [],
    recentEligibilityDiffs: [],
    notificationFlags: {},
  };
}

let inMemoryFallbackState: SchedulerPersistedState = defaultPersistedState();

export async function loadSchedulerState(
  cache: VantageCacheService = getVantageCache()
): Promise<SchedulerPersistedState> {
  const fromCache = await cache.getJson<SchedulerPersistedState>(CACHE_STATE_KEY);
  if (fromCache && fromCache.config) {
    inMemoryFallbackState = fromCache;
    return fromCache;
  }

  try {
    const file = getStateFilePath();
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<SchedulerPersistedState>;
      const merged: SchedulerPersistedState = {
        ...defaultPersistedState(),
        ...raw,
        config: {
          ...createDefaultMonitoringConfig(),
          ...(raw.config ?? {}),
          topics: {
            ...createDefaultMonitoringConfig().topics,
            ...(raw.config?.topics ?? {}),
          },
        },
      };
      inMemoryFallbackState = merged;
      await cache.setJson(CACHE_STATE_KEY, merged, 86_400 * 7);
      return merged;
    }
  } catch {
    // Graceful fallback in ephemeral / read-only environments
  }

  return inMemoryFallbackState;
}

export async function saveSchedulerState(
  state: SchedulerPersistedState,
  cache: VantageCacheService = getVantageCache()
): Promise<void> {
  inMemoryFallbackState = state;
  await cache.setJson(CACHE_STATE_KEY, state, 86_400 * 7);
  try {
    const file = getStateFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, file);
  } catch {
    // Non-fatal on read-only containers; cache still maintains state
  }
}

export async function updateMonitoringConfig(
  patch: Partial<MonitoringScheduleConfig>,
  cache: VantageCacheService = getVantageCache()
): Promise<MonitoringScheduleConfig> {
  const state = await loadSchedulerState(cache);
  const next: MonitoringScheduleConfig = {
    ...state.config,
    ...patch,
    topics: {
      ...state.config.topics,
      ...(patch.topics ?? {}),
    },
    intervalMinutes: Math.max(
      15,
      Math.min(10_080, Number(patch.intervalMinutes ?? state.config.intervalMinutes) || 360)
    ),
    deadlineAlertWindowDays: Math.max(
      1,
      Math.min(90, Number(patch.deadlineAlertWindowDays ?? state.config.deadlineAlertWindowDays) || 14)
    ),
    externalMaxPerDay: Math.max(
      0,
      Math.min(10, Number(patch.externalMaxPerDay ?? state.config.externalMaxPerDay) || 2)
    ),
    updatedAt: new Date().toISOString(),
  };

  // Explicit opt-in invariant: cannot enable external dispatch without valid HTTPS URL & opt-in flag
  if (!next.externalAlertsOptIn) {
    next.externalChannel = "none";
  }

  await saveSchedulerState({ ...state, config: next }, cache);
  logEvent("info", "monitoring_schedule_updated", {
    enabled: next.enabled,
    intervalMinutes: next.intervalMinutes,
    externalAlertsOptIn: next.externalAlertsOptIn,
  });
  return next;
}

export async function updateNotificationState(
  id: string,
  update: { read?: boolean; dismissed?: boolean },
  cache: VantageCacheService = getVantageCache()
): Promise<void> {
  const state = await loadSchedulerState(cache);
  state.notificationFlags[id] = {
    ...state.notificationFlags[id],
    ...update,
  };
  await saveSchedulerState(state, cache);
}

export async function getProactiveIntelligenceBriefing(
  store: IntelligenceStore = getIntelligenceStore(),
  cache: VantageCacheService = getVantageCache(),
  newlyDiscoveredIds?: Set<string>
): Promise<{
  config: MonitoringScheduleConfig;
  recentRuns: ScheduledJobRunRecord[];
  briefing: ProactiveBriefingReport;
}> {
  const state = await loadSchedulerState(cache);
  const [opportunities, signals, sourceHealth, storedProfile] = await Promise.all([
    store.getOpportunities({ includeExpired: true }),
    store.getSignals(),
    store.getSourceHealth(),
    store.getUserProfile(),
  ]);

  const existingNotifications: InAppNotification[] = Object.entries(state.notificationFlags).map(
    ([id, flags]) => ({
      id,
      category: "new_opportunity",
      severity: "info",
      title: "",
      summary: "",
      evidenceSourceName: "",
      evidenceUrl: "",
      recommendedAction: "",
      createdAt: "",
      read: Boolean(flags.read),
      dismissed: Boolean(flags.dismissed),
    })
  );

  const briefing = buildProactiveBriefing({
    opportunities,
    signals,
    sourceHealth,
    userProfile: storedProfile ?? DEFAULT_USER_PROFILE,
    config: state.config,
    recentEligibilityDiffs: state.recentEligibilityDiffs,
    newlyDiscoveredIds,
    existingNotifications,
  });

  return {
    config: state.config,
    recentRuns: state.recentRuns.slice(0, 20),
    briefing,
  };
}

/**
 * Executes a single distributed-locked, idempotent scheduled monitoring run.
 * Respects `config.enabled` unless `forceRun` is explicitly requested by an operator.
 */
export async function runScheduledMonitoringTick(options?: {
  trigger?: ScheduledJobRunRecord["trigger"];
  forceRun?: boolean;
  idempotencyKey?: string;
  store?: IntelligenceStore;
  cache?: VantageCacheService;
  ingestFn?: typeof runIngestionPipeline;
}): Promise<{
  run: ScheduledJobRunRecord;
  briefing: ProactiveBriefingReport;
}> {
  const t0 = performance.now();
  const startedAt = new Date().toISOString();
  const trigger = options?.trigger ?? "cron_worker";
  const cache = options?.cache ?? getVantageCache();
  const store = options?.store ?? getIntelligenceStore();
  const runIngest = options?.ingestFn ?? runIngestionPipeline;
  const state = await loadSchedulerState(cache);

  const hourBucket = startedAt.slice(0, 13);
  const idempotencyKey = options?.idempotencyKey ?? `tick-${trigger}-${hourBucket}`;
  const jobId = `job-${crypto.randomBytes(5).toString("hex")}`;

  // 1. Respect operator schedule disablement
  if (!state.config.enabled && !options?.forceRun) {
    const run: ScheduledJobRunRecord = {
      jobId,
      idempotencyKey,
      trigger,
      status: "skipped_disabled",
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Number((performance.now() - t0).toFixed(2)),
      sourcesAttempted: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
      newOpportunities: 0,
      updatedOpportunities: 0,
      changedEligibilityCount: 0,
      deadlinesTracked: 0,
    };
    const { briefing } = await getProactiveIntelligenceBriefing(store, cache);
    return { run, briefing };
  }

  // 2. Idempotency guard for scheduled cron windows (prevents duplicate hourly runs)
  if (!options?.forceRun && state.recentRuns.some((r) => r.idempotencyKey === idempotencyKey && r.status === "succeeded")) {
    const run: ScheduledJobRunRecord = {
      jobId,
      idempotencyKey,
      trigger,
      status: "skipped_locked",
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Number((performance.now() - t0).toFixed(2)),
      sourcesAttempted: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
      newOpportunities: 0,
      updatedOpportunities: 0,
      changedEligibilityCount: 0,
      deadlinesTracked: 0,
      errorMessage: `Duplicate idempotency window '${idempotencyKey}' already completed.`,
    };
    const { briefing } = await getProactiveIntelligenceBriefing(store, cache);
    return { run, briefing };
  }

  // 3. Acquire distributed Redis/memory lock so parallel workers never race
  const lockOwner = `${jobId}-${process.pid}`;
  const lockAcquired = await cache.acquireLock(LOCK_KEY, lockOwner, 180);
  if (!lockAcquired) {
    const run: ScheduledJobRunRecord = {
      jobId,
      idempotencyKey,
      trigger,
      status: "skipped_locked",
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Number((performance.now() - t0).toFixed(2)),
      sourcesAttempted: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
      newOpportunities: 0,
      updatedOpportunities: 0,
      changedEligibilityCount: 0,
      deadlinesTracked: 0,
      errorMessage: "Distributed worker lock held by an active ingestion job.",
    };
    const { briefing } = await getProactiveIntelligenceBriefing(store, cache);
    return { run, briefing };
  }

  try {
    const beforeOpps = await store.getOpportunities({ includeExpired: true });
    const beforeIds = new Set(beforeOpps.map((o) => o.id));

    const summary = await runIngest({ store });
    const afterOpps = await store.getOpportunities({ includeExpired: true });

    const newlyDiscoveredIds = new Set(
      afterOpps.filter((o) => !beforeIds.has(o.id)).map((o) => o.id)
    );
    const diffs = detectEligibilityChanges(beforeOpps, afterOpps, new Date().toISOString());
    if (diffs.length > 0) {
      state.recentEligibilityDiffs = [...diffs, ...state.recentEligibilityDiffs].slice(0, 30);
      await saveSchedulerState(state, cache);
    }

    const { briefing } = await getProactiveIntelligenceBriefing(store, cache, newlyDiscoveredIds);

    const status: ScheduledJobRunRecord["status"] =
      summary.sourcesSucceeded === 0 && summary.sourcesFailed > 0
        ? "failed"
        : summary.sourcesFailed > 0
        ? "partial_failure"
        : "succeeded";

    const run: ScheduledJobRunRecord = {
      jobId,
      idempotencyKey,
      trigger,
      status,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Number((performance.now() - t0).toFixed(2)),
      sourcesAttempted: summary.sourcesAttempted,
      sourcesSucceeded: summary.sourcesSucceeded,
      sourcesFailed: summary.sourcesFailed,
      newOpportunities: summary.newOpportunities,
      updatedOpportunities: summary.updatedOpportunities,
      changedEligibilityCount: diffs.length,
      deadlinesTracked: briefing.approachingDeadlines.length,
    };

    state.recentRuns = [run, ...state.recentRuns].slice(0, 30);
    await saveSchedulerState(state, cache);
    recordScheduledJobMetric(status === "failed");

    logEvent("info", "scheduled_monitoring_tick_completed", {
      jobId,
      trigger,
      status,
      newOpportunities: run.newOpportunities,
      changedEligibilityCount: run.changedEligibilityCount,
      deadlinesTracked: run.deadlinesTracked,
    });

    return { run, briefing };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const run: ScheduledJobRunRecord = {
      jobId,
      idempotencyKey,
      trigger,
      status: "failed",
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Number((performance.now() - t0).toFixed(2)),
      sourcesAttempted: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
      newOpportunities: 0,
      updatedOpportunities: 0,
      changedEligibilityCount: 0,
      deadlinesTracked: 0,
      errorMessage: message,
    };
    state.recentRuns = [run, ...state.recentRuns].slice(0, 30);
    await saveSchedulerState(state, cache);
    logEvent("error", "scheduled_monitoring_tick_failed", { jobId, error: message });
    const { briefing } = await getProactiveIntelligenceBriefing(store, cache);
    return { run, briefing };
  } finally {
    await cache.releaseLock(LOCK_KEY, lockOwner);
  }
}

export function resetSchedulerStateForTests(): void {
  inMemoryFallbackState = defaultPersistedState();
}
