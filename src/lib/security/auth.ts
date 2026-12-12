import crypto from "node:crypto";
import type { NextRequest } from "next/server";

interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();
const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString("hex");
export const SESSION_COOKIE_NAME = "vantage_session";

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

export function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getConfiguredAccessToken(): string | null {
  const admin = process.env.VANTAGE_ADMIN_TOKEN?.trim();
  if (admin) return admin;
  const ingest = process.env.VANTAGE_INGEST_TOKEN?.trim();
  if (ingest) return ingest;
  return null;
}

function getSigningSecret(): string {
  return (
    process.env.VANTAGE_SESSION_SECRET?.trim() ||
    getConfiguredAccessToken() ||
    EPHEMERAL_DEV_SECRET
  );
}

export function createSessionCookieValue(ttlSeconds = 8 * 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `v1.${exp}`;
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("hex");
  return `${payload}.${sig}`;
}

export function verifySessionCookieValue(cookieVal: string | undefined): boolean {
  if (!cookieVal) return false;
  const parts = cookieVal.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

  const payload = `${parts[0]}.${parts[1]}`;
  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("hex");
  return timingSafeMatch(parts[2], expectedSig);
}

export interface AuthCheckResult {
  authorized: boolean;
  mode: "token" | "session_cookie" | "dev_local" | "rejected";
  authRequired: boolean;
  reason?: string;
}

function isLocalLoopbackRequest(request: NextRequest): boolean {
  const host = (request.headers.get("host") ?? "").toLowerCase();
  const isLocalHost =
    host.startsWith("localhost:") ||
    host === "localhost" ||
    host.startsWith("127.0.0.1:") ||
    host === "127.0.0.1";

  if (!isLocalHost) return false;

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).hostname.toLowerCase();
      if (originHost !== "localhost" && originHost !== "127.0.0.1") {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Enforces the single-user workstation authentication boundary across private reads
 * (profile, saved opportunities, dashboard personal summary) and state-changing endpoints
 * (ingestion run, profile mutations, saved tracker mutations).
 */
export function verifyWorkstationAuthorization(request: NextRequest): AuthCheckResult {
  const configuredToken = getConfiguredAccessToken();
  const authHeader = request.headers.get("authorization")?.trim();
  const bearerToken = authHeader?.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : null;
  const headerToken =
    request.headers.get("x-vantage-token")?.trim() ||
    request.headers.get("x-vantage-ingest-token")?.trim() ||
    bearerToken;

  const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (verifySessionCookieValue(sessionCookie)) {
    return {
      authorized: true,
      mode: "session_cookie",
      authRequired: Boolean(configuredToken || process.env.NODE_ENV === "production"),
    };
  }

  if (configuredToken) {
    if (headerToken && timingSafeMatch(headerToken, configuredToken)) {
      return { authorized: true, mode: "token", authRequired: true };
    }
    return {
      authorized: false,
      mode: "rejected",
      authRequired: true,
      reason: "Authentication required. Provide a valid workstation token or active session.",
    };
  }

  if (process.env.NODE_ENV === "production") {
    return {
      authorized: false,
      mode: "rejected",
      authRequired: true,
      reason:
        "Workstation endpoints are locked in production unless VANTAGE_ADMIN_TOKEN or VANTAGE_INGEST_TOKEN is configured.",
    };
  }

  if (!isLocalLoopbackRequest(request)) {
    return {
      authorized: false,
      mode: "rejected",
      authRequired: true,
      reason: "Non-local request rejected without workstation access token.",
    };
  }

  return { authorized: true, mode: "dev_local", authRequired: false };
}

/**
 * Backward-compatible alias for ingestion trigger checks.
 */
export function verifyIngestAuthorization(request: NextRequest): AuthCheckResult {
  return verifyWorkstationAuthorization(request);
}
