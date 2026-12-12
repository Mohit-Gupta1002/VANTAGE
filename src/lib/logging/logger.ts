export type LogLevel = "info" | "warn" | "error" | "debug";

const REDACT_KEYS = new Set([
  "authorization",
  "cookie",
  "token",
  "apikey",
  "api_key",
  "secret",
  "password",
  "gemini_api_key",
  "openai_api_key",
  "anthropic_api_key",
  "tavily_api_key",
  "serper_api_key",
  "supabase_service_role_key",
  "vantage_ingest_token",
  "database_url",
]);

function redactValue(key: string, value: unknown): unknown {
  const normalizedKey = key.toLowerCase();
  for (const sensitive of REDACT_KEYS) {
    if (normalizedKey.includes(sensitive)) {
      return "[REDACTED]";
    }
  }
  if (typeof value === "string") {
    // Redact Bearer tokens or URL credentials if embedded in strings
    return value
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
      .replace(/(https?:\/\/)([^:@\s]+):([^@\s]+)@/gi, "$1[REDACTED]:[REDACTED]@");
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(key, item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactValue(k, v);
    }
    return out;
  }
  return value;
}

export function logEvent(
  level: LogLevel,
  event: string,
  meta: Record<string, unknown> = {}
): void {
  const sanitizedMeta = redactValue("meta", meta) as Record<string, unknown>;
  const entry = {
    ts: new Date().toISOString(),
    level,
    service: "vantage",
    event,
    ...sanitizedMeta,
  };

  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else if (process.env.NODE_ENV !== "test") {
    console.log(line);
  }
}
