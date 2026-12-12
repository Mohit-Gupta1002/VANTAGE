import crypto from "node:crypto";
import type { NextRequest } from "next/server";

interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  const cutoff = now - windowMs;
  const bucket = rateBuckets.get(bucketKey) ?? { timestamps: [] };
  const active = bucket.timestamps.filter((ts) => ts > cutoff);

  if (active.length >= maxRequests) {
    const oldest = active[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(bucketKey, { timestamps: active });
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  active.push(now);
  rateBuckets.set(bucketKey, { timestamps: active });
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - active.length),
    retryAfterSeconds: 0,
  };
}

export function getClientIdentifier(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  return forwarded || realIp || "local-client";
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface AuthCheckResult {
  authorized: boolean;
  mode: "token" | "dev_local" | "rejected";
  reason?: string;
}

/**
 * Protects administrative / ingestion trigger endpoints from unauthorized access.
 * - If VANTAGE_INGEST_TOKEN is configured, requires matching Bearer or x-vantage-ingest-token.
 * - In local development when no token is configured, permits only local loopback / same-origin UI triggers.
 * - In production without VANTAGE_INGEST_TOKEN, denies unauthenticated triggers by default.
 */
export function verifyIngestAuthorization(request: NextRequest): AuthCheckResult {
  const configuredToken = process.env.VANTAGE_INGEST_TOKEN?.trim();
  const authHeader = request.headers.get("authorization")?.trim();
  const bearerToken = authHeader?.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : null;
  const headerToken = request.headers.get("x-vantage-ingest-token")?.trim() || bearerToken;

  if (configuredToken) {
    if (headerToken && timingSafeMatch(headerToken, configuredToken)) {
      return { authorized: true, mode: "token" };
    }
    return {
      authorized: false,
      mode: "rejected",
      reason: "Invalid or missing VANTAGE_INGEST_TOKEN credential.",
    };
  }

  // No token configured
  if (process.env.NODE_ENV === "production") {
    return {
      authorized: false,
      mode: "rejected",
      reason: "Ingestion triggers are disabled in production unless VANTAGE_INGEST_TOKEN is configured.",
    };
  }

  const host = (request.headers.get("host") ?? "").toLowerCase();
  const isLocalHost =
    host.startsWith("localhost:") ||
    host === "localhost" ||
    host.startsWith("127.0.0.1:") ||
    host === "127.0.0.1";

  if (!isLocalHost) {
    return {
      authorized: false,
      mode: "rejected",
      reason: "Non-local ingestion trigger rejected without VANTAGE_INGEST_TOKEN.",
    };
  }

  return { authorized: true, mode: "dev_local" };
}
