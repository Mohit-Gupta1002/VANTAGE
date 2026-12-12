import dns from "node:dns/promises";
import { isPrivateOrLoopbackHost } from "./sanitize";
import { logEvent } from "../logging/logger";

export interface SafeFetchOptions {
  sourceId: string;
  allowedHosts: string[];
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRetries?: number;
  maxBytes?: number;
  rateLimitPerMinute?: number;
}

export interface SafeFetchResult {
  status: number;
  url: string;
  text: string;
  latencyMs: number;
}

const sourceRequestTimestamps = new Map<string, number[]>();

function enforceSourceRateLimit(sourceId: string, maxPerMinute: number): void {
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (sourceRequestTimestamps.get(sourceId) ?? []).filter((ts) => ts > windowStart);
  if (recent.length >= maxPerMinute) {
    throw new Error(`Rate limit exceeded for source '${sourceId}' (${maxPerMinute}/min)`);
  }
  recent.push(now);
  sourceRequestTimestamps.set(sourceId, recent);
}

async function assertSafeUrl(rawUrl: string, allowedHosts: string[]): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:") {
    throw new Error(`Unsafe protocol '${parsed.protocol}' rejected; only https: is allowed`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Embedded URL credentials are not allowed");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error(`Non-standard HTTPS port '${parsed.port}' rejected`);
  }

  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error(`Private or loopback host '${host}' rejected (SSRF protection)`);
  }

  const isAllowlisted = allowedHosts.some((allowed) => {
    const a = allowed.toLowerCase();
    return host === a || host.endsWith(`.${a}`);
  });
  if (!isAllowlisted) {
    throw new Error(`Host '${host}' is not in the approved allowlist for source`);
  }

  // Verify resolved DNS does not point to a private/loopback IP (prevents DNS rebinding SSRF)
  try {
    const records = await dns.lookup(host, { all: true });
    for (const rec of records) {
      if (isPrivateOrLoopbackHost(rec.address)) {
        throw new Error(`Resolved IP '${rec.address}' for '${host}' is private/loopback`);
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("private/loopback")) {
      throw err;
    }
    // If DNS lookup fails natively, fetch will fail with network error
  }

  return parsed;
}

async function readResponseWithLimit(response: Response, maxBytes: number): Promise<string> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new Error(`Response size ${contentLength} exceeds maxBytes ${maxBytes}`);
  }

  if (!response.body) {
    return await response.text();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error(`Response stream exceeded maxBytes limit (${maxBytes})`);
      }
      chunks.push(value);
    }
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}

/**
 * Hardened outbound HTTP client for approved public opportunity sources.
 * Enforces HTTPS, host allowlists, DNS SSRF checks, manual redirect verification,
 * timeouts, bounded retries, rate limits, and payload size caps.
 */
export async function safeFetch(
  targetUrl: string,
  options: SafeFetchOptions
): Promise<SafeFetchResult> {
  const {
    sourceId,
    allowedHosts,
    method = "GET",
    headers = {},
    body,
    timeoutMs = 10_000,
    maxRetries = 2,
    maxBytes = 5 * 1024 * 1024,
    rateLimitPerMinute = 15,
  } = options;

  enforceSourceRateLimit(sourceId, rateLimitPerMinute);

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const started = Date.now();
    try {
      let currentUrl = (await assertSafeUrl(targetUrl, allowedHosts)).toString();
      let redirects = 0;

      while (true) {
        const res = await fetch(currentUrl, {
          method: redirects === 0 ? method : "GET",
          headers: {
            "User-Agent": "VANTAGE-Intelligence-Engine/2.0 (+https://github.com/Mohit-Gupta1002/VANTAGE)",
            Accept: "application/json, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
            ...headers,
          },
          body: redirects === 0 ? body : undefined,
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });

        // Handle redirects safely
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          if (!location) {
            throw new Error(`Redirect (${res.status}) missing Location header`);
          }
          if (redirects >= 2) {
            throw new Error("Exceeded maximum redirect hops (2)");
          }
          const nextUrl = new URL(location, currentUrl).toString();
          await assertSafeUrl(nextUrl, allowedHosts);
          currentUrl = nextUrl;
          redirects++;
          continue;
        }

        const text = await readResponseWithLimit(res, maxBytes);
        const latencyMs = Date.now() - started;

        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText} from ${sourceId}`);
        }

        return {
          status: res.status,
          url: currentUrl,
          text,
          latencyMs,
        };
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      logEvent("warn", "safe_fetch_attempt_failed", {
        sourceId,
        attempt: attempt + 1,
        maxRetries: maxRetries + 1,
        error: lastError.message,
      });

      if (attempt < maxRetries) {
        const backoffMs = 250 * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
  }

  throw lastError ?? new Error(`safeFetch failed for ${sourceId}`);
}
