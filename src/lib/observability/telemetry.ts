import crypto from "node:crypto";
import type { TelemetryMetricSnapshot } from "../../types/index";
import { getVantageCache } from "../cache/redisCache";
import { getAiBudgetStatus } from "../security/budget";
import type { IntelligenceStore } from "../storage";

export interface TelemetrySpan {
  spanId: string;
  traceId: string;
  name: string;
  status: "ok" | "error";
  durationMs: number;
  startedAt: string;
  attributes: Record<string, string | number | boolean>;
}

const PROCESS_STARTED_MS = Date.now();
const MAX_RECENT_SPANS = 60;

const metricsState = {
  apiRequestsTotal: 0,
  apiErrorsTotal: 0,
  apiLatencySumMs: 0,
  authFailuresTotal: 0,
  ingestionRunsTotal: 0,
  ingestionFailuresTotal: 0,
  scheduledJobsTotal: 0,
  scheduledJobFailuresTotal: 0,
  agentExecutionsTotal: 0,
  agentToolCallsTotal: 0,
  agentToolErrorsTotal: 0,
  retrievalExecutionsTotal: 0,
  retrievalLatencySumMs: 0,
  aiCallsTotal: 0,
  recentSpans: [] as TelemetrySpan[],
};

export function generateTraceContext(): { traceId: string; spanId: string } {
  return {
    traceId: crypto.randomBytes(16).toString("hex"),
    spanId: crypto.randomBytes(8).toString("hex"),
  };
}

function recordSpan(span: TelemetrySpan): void {
  metricsState.recentSpans.unshift(span);
  if (metricsState.recentSpans.length > MAX_RECENT_SPANS) {
    metricsState.recentSpans.length = MAX_RECENT_SPANS;
  }
}

export async function traceSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: () => Promise<T>
): Promise<T> {
  const { traceId, spanId } = generateTraceContext();
  const startedAt = new Date().toISOString();
  const t0 = performance.now();
  try {
    const out = await fn();
    recordSpan({
      spanId,
      traceId,
      name,
      status: "ok",
      durationMs: Number((performance.now() - t0).toFixed(2)),
      startedAt,
      attributes,
    });
    return out;
  } catch (err) {
    recordSpan({
      spanId,
      traceId,
      name,
      status: "error",
      durationMs: Number((performance.now() - t0).toFixed(2)),
      startedAt,
      attributes: {
        ...attributes,
        errorType: err instanceof Error ? err.name : "Error",
      },
    });
    throw err;
  }
}

export function recordApiRequestMetric(durationMs: number, status: number, routeName: string): void {
  metricsState.apiRequestsTotal += 1;
  metricsState.apiLatencySumMs += Math.max(0, durationMs);
  if (status >= 500) {
    metricsState.apiErrorsTotal += 1;
  }
  const { traceId, spanId } = generateTraceContext();
  recordSpan({
    spanId,
    traceId,
    name: `http.${routeName}`,
    status: status >= 500 ? "error" : "ok",
    durationMs: Number(durationMs.toFixed(2)),
    startedAt: new Date().toISOString(),
    attributes: { "http.status_code": status, "http.route": routeName },
  });
}

export function recordAuthFailureMetric(): void {
  metricsState.authFailuresTotal += 1;
}

export function recordIngestionMetric(failed: boolean): void {
  metricsState.ingestionRunsTotal += 1;
  if (failed) metricsState.ingestionFailuresTotal += 1;
}

export function recordScheduledJobMetric(failed: boolean): void {
  metricsState.scheduledJobsTotal += 1;
  if (failed) metricsState.scheduledJobFailuresTotal += 1;
}

export function recordRetrievalMetric(durationMs: number, mode: string): void {
  metricsState.retrievalExecutionsTotal += 1;
  metricsState.retrievalLatencySumMs += Math.max(0, durationMs);
  const { traceId, spanId } = generateTraceContext();
  recordSpan({
    spanId,
    traceId,
    name: "rag.retrieve",
    status: "ok",
    durationMs: Number(durationMs.toFixed(2)),
    startedAt: new Date().toISOString(),
    attributes: { "retrieval.mode": mode },
  });
}

export function recordAgentMetric(params: {
  toolCalls: number;
  toolErrors: number;
  usedCloudAi: boolean;
  durationMs: number;
  mode: string;
}): void {
  metricsState.agentExecutionsTotal += 1;
  metricsState.agentToolCallsTotal += params.toolCalls;
  metricsState.agentToolErrorsTotal += params.toolErrors;
  if (params.usedCloudAi) metricsState.aiCallsTotal += 1;
  const { traceId, spanId } = generateTraceContext();
  recordSpan({
    spanId,
    traceId,
    name: "adk.execute",
    status: params.toolErrors > 0 ? "error" : "ok",
    durationMs: Number(params.durationMs.toFixed(2)),
    startedAt: new Date().toISOString(),
    attributes: {
      "agent.mode": params.mode,
      "agent.tools": params.toolCalls,
      "agent.cloud_ai": params.usedCloudAi,
    },
  });
}

export function recordCloudAiCallMetric(): void {
  metricsState.aiCallsTotal += 1;
}

export function getTelemetrySnapshot(store?: Pick<IntelligenceStore, "backend">): TelemetryMetricSnapshot {
  const cache = getVantageCache();
  const cacheStats = cache.getStats();
  const budget = getAiBudgetStatus();

  return {
    capturedAt: new Date().toISOString(),
    processUptimeSeconds: Math.floor((Date.now() - PROCESS_STARTED_MS) / 1000),
    apiRequestsTotal: metricsState.apiRequestsTotal,
    apiErrorsTotal: metricsState.apiErrorsTotal,
    apiAvgLatencyMs:
      metricsState.apiRequestsTotal > 0
        ? Number((metricsState.apiLatencySumMs / metricsState.apiRequestsTotal).toFixed(2))
        : 0,
    authFailuresTotal: metricsState.authFailuresTotal,
    ingestionRunsTotal: metricsState.ingestionRunsTotal,
    ingestionFailuresTotal: metricsState.ingestionFailuresTotal,
    scheduledJobsTotal: metricsState.scheduledJobsTotal,
    scheduledJobFailuresTotal: metricsState.scheduledJobFailuresTotal,
    agentExecutionsTotal: metricsState.agentExecutionsTotal,
    agentToolCallsTotal: metricsState.agentToolCallsTotal,
    agentToolErrorsTotal: metricsState.agentToolErrorsTotal,
    retrievalExecutionsTotal: metricsState.retrievalExecutionsTotal,
    retrievalAvgLatencyMs:
      metricsState.retrievalExecutionsTotal > 0
        ? Number((metricsState.retrievalLatencySumMs / metricsState.retrievalExecutionsTotal).toFixed(2))
        : 0,
    aiCallsTotal: metricsState.aiCallsTotal,
    aiEstimatedUsdToday: budget.spentUsd,
    cacheBackend: cacheStats.backend,
    cacheHitRate: cacheStats.hitRate,
    storageBackend: store?.backend ?? (process.env.DATABASE_URL ? "postgres" : "sqlite"),
    recentSpans: metricsState.recentSpans.slice(0, 20),
  };
}

export function formatPrometheusMetrics(snapshot: TelemetryMetricSnapshot): string {
  return [
    "# HELP vantage_uptime_seconds Process uptime in seconds",
    "# TYPE vantage_uptime_seconds gauge",
    `vantage_uptime_seconds ${snapshot.processUptimeSeconds}`,
    "# HELP vantage_api_requests_total Total instrumented API requests",
    "# TYPE vantage_api_requests_total counter",
    `vantage_api_requests_total ${snapshot.apiRequestsTotal}`,
    "# HELP vantage_api_errors_total Total 5xx API errors",
    "# TYPE vantage_api_errors_total counter",
    `vantage_api_errors_total ${snapshot.apiErrorsTotal}`,
    "# HELP vantage_auth_failures_total Unauthorized/spoof authentication failures",
    "# TYPE vantage_auth_failures_total counter",
    `vantage_auth_failures_total ${snapshot.authFailuresTotal}`,
    "# HELP vantage_retrieval_avg_latency_ms Average retrieval latency in milliseconds",
    "# TYPE vantage_retrieval_avg_latency_ms gauge",
    `vantage_retrieval_avg_latency_ms ${snapshot.retrievalAvgLatencyMs}`,
    "# HELP vantage_cache_hit_rate Cache hit ratio",
    "# TYPE vantage_cache_hit_rate gauge",
    `vantage_cache_hit_rate ${snapshot.cacheHitRate}`,
    "# HELP vantage_ai_estimated_usd_today Estimated cloud AI spend today in USD",
    "# TYPE vantage_ai_estimated_usd_today gauge",
    `vantage_ai_estimated_usd_today ${snapshot.aiEstimatedUsdToday}`,
    "# HELP vantage_scheduled_jobs_total Total scheduled worker executions",
    "# TYPE vantage_scheduled_jobs_total counter",
    `vantage_scheduled_jobs_total ${snapshot.scheduledJobsTotal}`,
    "",
  ].join("\n");
}

export function resetTelemetryForTests(): void {
  metricsState.apiRequestsTotal = 0;
  metricsState.apiErrorsTotal = 0;
  metricsState.apiLatencySumMs = 0;
  metricsState.authFailuresTotal = 0;
  metricsState.ingestionRunsTotal = 0;
  metricsState.ingestionFailuresTotal = 0;
  metricsState.scheduledJobsTotal = 0;
  metricsState.scheduledJobFailuresTotal = 0;
  metricsState.agentExecutionsTotal = 0;
  metricsState.agentToolCallsTotal = 0;
  metricsState.agentToolErrorsTotal = 0;
  metricsState.retrievalExecutionsTotal = 0;
  metricsState.retrievalLatencySumMs = 0;
  metricsState.aiCallsTotal = 0;
  metricsState.recentSpans = [];
}
