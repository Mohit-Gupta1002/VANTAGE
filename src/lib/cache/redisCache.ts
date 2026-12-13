import crypto from "node:crypto";
import Redis from "ioredis";
import type { CacheTelemetryStats } from "../../types/index";
import { logEvent } from "../logging/logger";

export interface RedisClientLike {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    mode?: "EX",
    ttlSeconds?: number,
    condition?: "NX"
  ): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  incr(key: string): Promise<number>;
  incrbyfloat(key: string, increment: number): Promise<string>;
  expire(key: string, seconds: number): Promise<number>;
  keys(pattern: string): Promise<string[]>;
  eval?(script: string, numkeys: number, ...args: Array<string | number>): Promise<unknown>;
  quit(): Promise<unknown>;
}

interface MemoryEntry {
  value: string;
  expiresAtMs: number;
}

/**
 * Redis-backed caching & distributed counter service with bounded in-memory TTL fallback.
 *
 * Design Note (RedisVL Evaluation):
 * Vector indexing and cosine similarity remain on PostgreSQL + pgvector so vectors share ACID
 * transactions, foreign keys, and metadata filters alongside entities/opportunities. Redis is
 * dedicated to low-latency query caching, session/working context, source freshness, distributed
 * rate limiting, and atomic AI spend accounting without duplicating vector infrastructure.
 */
export class VantageCacheService {
  private readonly redis: RedisClientLike | null;
  private readonly memory = new Map<string, MemoryEntry>();
  private readonly maxMemoryEntries = 300;
  private hits = 0;
  private misses = 0;
  private invalidations = 0;
  private redisHealthy = false;

  constructor(redisClientOrUrl?: RedisClientLike | string) {
    if (redisClientOrUrl === "memory_fallback") {
      this.redis = null;
      this.redisHealthy = false;
      return;
    }

    if (redisClientOrUrl && typeof redisClientOrUrl !== "string") {
      this.redis = redisClientOrUrl;
      this.redisHealthy = true;
      return;
    }

    const url = (
      typeof redisClientOrUrl === "string" ? redisClientOrUrl : process.env.REDIS_URL ?? ""
    ).trim();
    const isRealRedisUrl =
      Boolean(url) && url !== "redis://localhost:6379" && url.startsWith("redis");

    if (isRealRedisUrl || process.env.VANTAGE_ENABLE_LOCAL_REDIS === "true") {
      try {
        const client = new Redis(url || "redis://127.0.0.1:6379", {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          connectTimeout: 1500,
          enableOfflineQueue: false,
        });
        client.on("error", (err) => {
          this.redisHealthy = false;
          logEvent("warn", "redis_connection_fallback", { error: err.message });
        });
        client.on("ready", () => {
          this.redisHealthy = true;
        });
        this.redis = client as unknown as RedisClientLike;
        this.redisHealthy = true;
      } catch {
        this.redis = null;
        this.redisHealthy = false;
      }
    } else {
      this.redis = null;
      this.redisHealthy = false;
    }
  }

  public getBackendKind(): "redis" | "memory_fallback" {
    return this.redis && this.redisHealthy ? "redis" : "memory_fallback";
  }

  private sweepExpired(): void {
    const now = Date.now();
    for (const [k, v] of this.memory.entries()) {
      if (v.expiresAtMs > 0 && v.expiresAtMs <= now) {
        this.memory.delete(k);
      }
    }
  }

  private setMemory(key: string, value: string, ttlSeconds: number): void {
    this.sweepExpired();
    if (this.memory.size >= this.maxMemoryEntries && !this.memory.has(key)) {
      const oldest = this.memory.keys().next().value;
      if (oldest) this.memory.delete(oldest);
    }
    this.memory.set(key, {
      value,
      expiresAtMs: ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : 0,
    });
  }

  private getMemory(key: string): string | null {
    const item = this.memory.get(key);
    if (!item) return null;
    if (item.expiresAtMs > 0 && item.expiresAtMs <= Date.now()) {
      this.memory.delete(key);
      return null;
    }
    return item.value;
  }

  public async getJson<T>(key: string): Promise<T | null> {
    if (this.redis && this.redisHealthy) {
      try {
        const raw = await this.redis.get(key);
        if (raw !== null) {
          this.hits += 1;
          return JSON.parse(raw) as T;
        }
        this.misses += 1;
        return null;
      } catch {
        this.redisHealthy = false;
      }
    }

    const memRaw = this.getMemory(key);
    if (memRaw !== null) {
      this.hits += 1;
      return JSON.parse(memRaw) as T;
    }
    this.misses += 1;
    return null;
  }

  public async setJson(key: string, value: unknown, ttlSeconds = 300): Promise<void> {
    const serialized = JSON.stringify(value);
    if (this.redis && this.redisHealthy) {
      try {
        await this.redis.set(key, serialized, "EX", Math.max(1, ttlSeconds));
        return;
      } catch {
        this.redisHealthy = false;
      }
    }
    this.setMemory(key, serialized, ttlSeconds);
  }

  /**
   * Distributed lock primitive (Redis SET ... EX ... NX, falling back to in-memory lock).
   */
  public async acquireLock(key: string, ownerToken: string, ttlSeconds = 120): Promise<boolean> {
    if (this.redis && this.redisHealthy) {
      try {
        const res = await this.redis.set(key, ownerToken, "EX", Math.max(5, ttlSeconds), "NX");
        return res === "OK";
      } catch {
        this.redisHealthy = false;
      }
    }
    this.sweepExpired();
    if (this.memory.has(key)) return false;
    this.setMemory(key, ownerToken, ttlSeconds);
    return true;
  }

  public async releaseLock(key: string, ownerToken: string): Promise<void> {
    const curMem = this.getMemory(key);
    if (curMem === ownerToken) {
      this.memory.delete(key);
    }
    if (this.redis && this.redisHealthy) {
      try {
        const cur = await this.redis.get(key);
        if (cur === ownerToken) {
          await this.redis.del(key);
        }
      } catch {
        this.redisHealthy = false;
      }
    }
  }

  public async deleteKey(key: string): Promise<void> {
    this.invalidations += 1;
    this.memory.delete(key);
    if (this.redis && this.redisHealthy) {
      try {
        await this.redis.del(key);
      } catch {
        this.redisHealthy = false;
      }
    }
  }

  public async invalidatePrefix(prefix: string): Promise<number> {
    let count = 0;
    for (const k of Array.from(this.memory.keys())) {
      if (k.startsWith(prefix)) {
        this.memory.delete(k);
        count += 1;
      }
    }
    if (this.redis && this.redisHealthy) {
      try {
        const keys = await this.redis.keys(`${prefix}*`);
        if (keys.length > 0) {
          await this.redis.del(...keys);
          count += keys.length;
        }
      } catch {
        this.redisHealthy = false;
      }
    }
    if (count > 0) this.invalidations += count;
    return count;
  }

  public async incrWithExpiry(key: string, ttlSeconds: number): Promise<number> {
    if (this.redis && this.redisHealthy) {
      try {
        const val = await this.redis.incr(key);
        if (val === 1 && ttlSeconds > 0) {
          await this.redis.expire(key, ttlSeconds);
        }
        return val;
      } catch {
        this.redisHealthy = false;
      }
    }

    const prev = Number(this.getMemory(key) ?? "0");
    const next = prev + 1;
    this.setMemory(key, String(next), ttlSeconds);
    return next;
  }

  public async incrByFloatWithExpiry(
    key: string,
    delta: number,
    ttlSeconds: number
  ): Promise<number> {
    if (this.redis && this.redisHealthy) {
      try {
        const raw = await this.redis.incrbyfloat(key, delta);
        if (ttlSeconds > 0) {
          await this.redis.expire(key, ttlSeconds);
        }
        return Number(raw);
      } catch {
        this.redisHealthy = false;
      }
    }

    const prev = Number(this.getMemory(key) ?? "0");
    const next = Number((prev + delta).toFixed(8));
    this.setMemory(key, String(next), ttlSeconds);
    return next;
  }

  public async evalLua(
    script: string,
    keys: string[],
    args: Array<string | number>
  ): Promise<unknown | null> {
    if (this.redis && this.redisHealthy && typeof this.redis.eval === "function") {
      try {
        return await this.redis.eval(script, keys.length, ...keys, ...args);
      } catch {
        this.redisHealthy = false;
      }
    }
    return null;
  }

  public async getFloat(key: string): Promise<number> {
    if (this.redis && this.redisHealthy) {
      try {
        const raw = await this.redis.get(key);
        return raw ? Number(raw) : 0;
      } catch {
        this.redisHealthy = false;
      }
    }
    const raw = this.getMemory(key);
    return raw ? Number(raw) : 0;
  }

  public buildPublicQueryKey(params: {
    query: string;
    mode: string;
    domain?: string;
    geography?: string;
    storeLocation?: string;
  }): string {
    const hash = crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          q: params.query.trim().toLowerCase(),
          m: params.mode,
          d: params.domain ?? "All",
          g: params.geography ?? "All",
          s: params.storeLocation ?? "default",
        })
      )
      .digest("hex")
      .slice(0, 20);
    return `vantage:q:${hash}`;
  }

  public buildUserSessionKey(userId: string, workspaceId: string, sessionId: string): string {
    return `vantage:sess:${userId}:${workspaceId}:${sessionId}`;
  }

  public buildUserContextKey(userId: string, workspaceId: string, contextKey: string): string {
    return `vantage:ctx:${userId}:${workspaceId}:${contextKey}`;
  }

  public getStats(): CacheTelemetryStats {
    const total = this.hits + this.misses;
    return {
      backend: this.getBackendKind(),
      hits: this.hits,
      misses: this.misses,
      invalidations: this.invalidations,
      hitRate: total > 0 ? Number((this.hits / total).toFixed(4)) : 0,
    };
  }

  public resetMetricsForTests(): void {
    this.hits = 0;
    this.misses = 0;
    this.invalidations = 0;
    this.memory.clear();
  }

  public async close(): Promise<void> {
    if (this.redis) {
      try {
        await Promise.race([
          this.redis.quit(),
          new Promise((resolve) => setTimeout(resolve, 400)),
        ]);
      } catch {
        // ignore close failure
      }
      const maybeDisconnect = this.redis as unknown as { disconnect?: () => void };
      if (typeof maybeDisconnect.disconnect === "function") {
        maybeDisconnect.disconnect();
      }
    }
  }
}

let sharedCache: VantageCacheService | null = null;

export function getVantageCache(): VantageCacheService {
  if (!sharedCache) {
    sharedCache = new VantageCacheService();
  }
  return sharedCache;
}

export async function resetVantageCache(): Promise<void> {
  if (sharedCache) {
    await sharedCache.close();
    sharedCache = null;
  }
}
