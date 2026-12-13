/**
 * Server-side token & cost budget limiter for paid cloud model invocations.
 */

import crypto from "node:crypto";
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

export interface AiBudgetReservation extends AiBudgetCheck {
  reservationId?: string;
  reservedUsd: number;
  backend: "redis_atomic" | "memory_atomic";
}

interface ReservationRecord {
  id: string;
  dayKey: string;
  usdKey: string;
  reservedUsd: number;
  backend: "redis_atomic" | "memory_atomic";
  reconciled: boolean;
}

const activeReservations = new Map<string, ReservationRecord>();

const REDIS_RESERVE_LUA = `
local usdKey = KEYS[1]
local reqKey = KEYS[2]
local reserveUsd = tonumber(ARGV[1])
local maxDailyUsd = tonumber(ARGV[2])
local maxReqs = tonumber(ARGV[3])
local dayTtl = tonumber(ARGV[4])
local hourTtl = tonumber(ARGV[5])

local curReqs = tonumber(redis.call('GET', reqKey) or '0')
local curUsd = tonumber(redis.call('GET', usdKey) or '0')

if (curReqs + 1) > maxReqs then
  return {0, tostring(curUsd), tostring(curReqs), 'hourly_limit'}
end
if (curUsd + reserveUsd) > maxDailyUsd then
  return {0, tostring(curUsd), tostring(curReqs), 'daily_cap'}
end

local nextReqs = redis.call('INCR', reqKey)
if nextReqs == 1 then
  redis.call('EXPIRE', reqKey, hourTtl)
end
local nextUsd = redis.call('INCRBYFLOAT', usdKey, reserveUsd)
redis.call('EXPIRE', usdKey, dayTtl)
return {1, tostring(nextUsd), tostring(nextReqs), 'reserved'}
`;

const REDIS_RECONCILE_LUA = `
local usdKey = KEYS[1]
local deltaUsd = tonumber(ARGV[1])
local dayTtl = tonumber(ARGV[2])
local curUsd = tonumber(redis.call('GET', usdKey) or '0')
local nextUsd = curUsd + deltaUsd
if nextUsd < 0 then
  nextUsd = 0
end
redis.call('SET', usdKey, string.format('%.8f', nextUsd), 'EX', dayTtl)
return tostring(nextUsd)
`;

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
  activeReservations.clear();
}

export async function resetAiBudgetAsyncForTests(): Promise<void> {
  resetAiBudgetForTests();
  const cache = getVantageCache();
  await cache.invalidatePrefix("vantage:budget:");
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

/**
 * Atomically checks and reserves both hourly request quota and daily USD cap
 * before any paid Gemini or ADK invocation executes, preventing concurrent TOCTOU races.
 */
export async function reserveAiExecutionBudget(
  estimatedMaxCallUsd = 0.01,
  cfg: AiBudgetConfig = DEFAULT_CONFIG
): Promise<AiBudgetReservation> {
  const safeReserve = Math.max(0, Number(estimatedMaxCallUsd.toFixed(8)));
  const cache = getVantageCache();
  const today = new Date().toISOString().slice(0, 10);
  const hourKey = new Date().toISOString().slice(0, 13);
  const usdKey = `vantage:budget:usd:${today}`;
  const reqKey = `vantage:budget:req:${hourKey}`;

  if (cache.getBackendKind() === "redis") {
    const luaRes = (await cache.evalLua(
      REDIS_RESERVE_LUA,
      [usdKey, reqKey],
      [safeReserve, cfg.maxDailyUsd, cfg.maxRequestsPerHour, 86_400, 3_600]
    )) as [number | string, string, string, string] | null;

    if (Array.isArray(luaRes) && luaRes.length >= 4) {
      const ok = Number(luaRes[0]) === 1;
      const curUsd = Number(luaRes[1] ?? 0);
      const curReqs = Number(luaRes[2] ?? 0);
      const code = String(luaRes[3] ?? "");
      if (!ok) {
        return {
          allowed: false,
          reservedUsd: 0,
          backend: "redis_atomic",
          remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - curUsd).toFixed(6)),
          requestsLastHour: curReqs,
          reason:
            code === "hourly_limit"
              ? `Hourly cloud AI request budget exceeded (${cfg.maxRequestsPerHour}/hr, atomic Redis lock).`
              : `Daily cloud AI spend cap reached ($${cfg.maxDailyUsd.toFixed(2)} USD, atomic Redis lock).`,
        };
      }
      const reservationId = `res-${crypto.randomBytes(6).toString("hex")}`;
      activeReservations.set(reservationId, {
        id: reservationId,
        dayKey: today,
        usdKey,
        reservedUsd: safeReserve,
        backend: "redis_atomic",
        reconciled: false,
      });
      return {
        allowed: true,
        reservationId,
        reservedUsd: safeReserve,
        backend: "redis_atomic",
        remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - curUsd).toFixed(6)),
        requestsLastHour: curReqs,
      };
    }
  }

  // Synchronous atomic in-process reservation when Redis is unavailable
  const now = Date.now();
  rolloverIfNeeded(now);
  if (hourlyTimestamps.length >= cfg.maxRequestsPerHour) {
    return {
      allowed: false,
      reservedUsd: 0,
      backend: "memory_atomic",
      remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - dailySpendUsd).toFixed(6)),
      requestsLastHour: hourlyTimestamps.length,
      reason: `Hourly cloud AI request budget exceeded (${cfg.maxRequestsPerHour}/hr, atomic local lock).`,
    };
  }
  if (dailySpendUsd + safeReserve > cfg.maxDailyUsd) {
    return {
      allowed: false,
      reservedUsd: 0,
      backend: "memory_atomic",
      remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - dailySpendUsd).toFixed(6)),
      requestsLastHour: hourlyTimestamps.length,
      reason: `Daily cloud AI spend cap reached ($${cfg.maxDailyUsd.toFixed(2)} USD, atomic local lock).`,
    };
  }

  hourlyTimestamps.push(now);
  dailySpendUsd = Number((dailySpendUsd + safeReserve).toFixed(8));
  const reservationId = `res-${crypto.randomBytes(6).toString("hex")}`;
  activeReservations.set(reservationId, {
    id: reservationId,
    dayKey: currentDayKey,
    usdKey,
    reservedUsd: safeReserve,
    backend: "memory_atomic",
    reconciled: false,
  });

  return {
    allowed: true,
    reservationId,
    reservedUsd: safeReserve,
    backend: "memory_atomic",
    remainingDailyUsd: Number(Math.max(0, cfg.maxDailyUsd - dailySpendUsd).toFixed(6)),
    requestsLastHour: hourlyTimestamps.length,
  };
}

/**
 * Reconciles a prior atomic AI budget reservation against actual consumed USD
 * (refunding unused reserved margin or releasing reserved spend on upstream failure).
 */
export async function reconcileAiExecutionBudget(
  reservationId: string | undefined,
  actualUsd: number
): Promise<void> {
  if (!reservationId) return;
  const rec = activeReservations.get(reservationId);
  if (!rec || rec.reconciled) return;
  rec.reconciled = true;
  activeReservations.delete(reservationId);

  const safeActual = Math.max(0, Number(actualUsd.toFixed(8)));
  const delta = Number((safeActual - rec.reservedUsd).toFixed(8));

  if (rec.backend === "redis_atomic") {
    const cache = getVantageCache();
    if (cache.getBackendKind() === "redis") {
      const luaOut = await cache.evalLua(REDIS_RECONCILE_LUA, [rec.usdKey], [delta, 86_400]);
      if (luaOut !== null) return;
    }
  }

  rolloverIfNeeded(Date.now());
  if (rec.dayKey === currentDayKey) {
    dailySpendUsd = Number(Math.max(0, dailySpendUsd + delta).toFixed(8));
  }
}
