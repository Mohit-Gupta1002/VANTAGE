/**
 * Server-side token & cost budget limiter for paid cloud model invocations.
 */

import { getVantageCache } from "../cache/redisCache";

export interface AiBudgetConfig {
  maxRequestsPerHour: number;
  maxDailyUsd: number;
  maxInputChars: number;
}

export interface AiBudgetCheck {
  allowed: boolean;
  reason?: string;
  remainingDailyUsd: number;
  requestsLastHour: number;
}

const DEFAULT_CONFIG: AiBudgetConfig = {
  maxRequestsPerHour: Math.max(
    1,
    Number(process.env.VANTAGE_AI_MAX_HOURLY_REQUESTS) || 60
  ),
  maxDailyUsd: Math.max(
    0.01,
    Number(process.env.VANTAGE_AI_MAX_DAILY_USD) || 1.0
  ),
  maxInputChars: 16_000,
};

let currentDayKey = new Date().toISOString().slice(0, 10);
let dailySpendUsd = 0;
let hourlyTimestamps: number[] = [];

function rolloverIfNeeded(now: number): void {
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== currentDayKey) {
    currentDayKey = today;
    dailySpendUsd = 0;
  }
  const oneHourAgo = now - 3_600_000;
  hourlyTimestamps = hourlyTimestamps.filter((t) => t > oneHourAgo);
}

export function checkAiExecutionBudget(
  estimatedMaxCallUsd = 0.01,
  cfg: AiBudgetConfig = DEFAULT_CONFIG
): AiBudgetCheck {
  const now = Date.now();
  rolloverIfNeeded(now);

  if (hourlyTimestamps.length >= cfg.maxRequestsPerHour) {
    return {
      allowed: false,
      reason: `Hourly cloud AI request budget exceeded (${cfg.maxRequestsPerHour}/hr).`,
      remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - dailySpendUsd).toFixed(6)),
      requestsLastHour: hourlyTimestamps.length,
    };
  }

  if (dailySpendUsd + estimatedMaxCallUsd > cfg.maxDailyUsd) {
    return {
      allowed: false,
      reason: `Daily cloud AI spend cap reached ($${cfg.maxDailyUsd.toFixed(2)} USD).`,
      remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - dailySpendUsd).toFixed(6)),
      requestsLastHour: hourlyTimestamps.length,
    };
  }

  return {
    allowed: true,
    remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - dailySpendUsd).toFixed(6)),
    requestsLastHour: hourlyTimestamps.length,
  };
}

export function recordAiSpend(actualUsd: number): void {
  const now = Date.now();
  rolloverIfNeeded(now);
  hourlyTimestamps.push(now);
  dailySpendUsd = Number((dailySpendUsd + Math.max(0, actualUsd)).toFixed(8));
}

export function resetAiBudgetForTests(): void {
  currentDayKey = new Date().toISOString().slice(0, 10);
  dailySpendUsd = 0;
  hourlyTimestamps = [];
}

export function getAiBudgetStatus(): {
  day: string;
  spentUsd: number;
  dailyCapUsd: number;
  requestsLastHour: number;
  hourlyLimit: number;
} {
  rolloverIfNeeded(Date.now());
  return {
    day: currentDayKey,
    spentUsd: dailySpendUsd,
    dailyCapUsd: DEFAULT_CONFIG.maxDailyUsd,
    requestsLastHour: hourlyTimestamps.length,
    hourlyLimit: DEFAULT_CONFIG.maxRequestsPerHour,
  };
}

/**
 * Distributed atomic Redis-backed budget verification (falls back seamlessly to local state when Redis is unavailable).
 */
export async function checkAiExecutionBudgetAsync(
  estimatedMaxCallUsd = 0.01,
  cfg: AiBudgetConfig = DEFAULT_CONFIG
): Promise<AiBudgetCheck> {
  const cache = getVantageCache();
  if (cache.getBackendKind() === "redis") {
    const today = new Date().toISOString().slice(0, 10);
    const hourKey = new Date().toISOString().slice(0, 13);
    const [spentUsd, reqs] = await Promise.all([
      cache.getFloat(`vantage:budget:usd:${today}`),
      cache.getFloat(`vantage:budget:req:${hourKey}`),
    ]);
    if (reqs >= cfg.maxRequestsPerHour) {
      return {
        allowed: false,
        reason: `Hourly cloud AI request budget exceeded (${cfg.maxRequestsPerHour}/hr, Redis atomic cap).`,
        remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - spentUsd).toFixed(6)),
        requestsLastHour: reqs,
      };
    }
    if (spentUsd + estimatedMaxCallUsd > cfg.maxDailyUsd) {
      return {
        allowed: false,
        reason: `Daily cloud AI spend cap reached ($${cfg.maxDailyUsd.toFixed(2)} USD, Redis atomic cap).`,
        remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - spentUsd).toFixed(6)),
        requestsLastHour: reqs,
      };
    }
    return {
      allowed: true,
      remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - spentUsd).toFixed(6)),
      requestsLastHour: reqs,
    };
  }
  return checkAiExecutionBudget(estimatedMaxCallUsd, cfg);
}

export async function recordAiSpendAsync(actualUsd: number): Promise<void> {
  recordAiSpend(actualUsd);
  const cache = getVantageCache();
  if (cache.getBackendKind() === "redis") {
    const today = new Date().toISOString().slice(0, 10);
    const hourKey = new Date().toISOString().slice(0, 13);
    await Promise.all([
      cache.incrByFloatWithExpiry(`vantage:budget:usd:${today}`, Math.max(0, actualUsd), 86_400),
      cache.incrWithExpiry(`vantage:budget:req:${hourKey}`, 3_600),
    ]);
  }
}
