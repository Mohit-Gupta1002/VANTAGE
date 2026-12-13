const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /<\s*\|?\s*(?:im_start|im_end|system|assistant|user)\s*\|?\s*>/gi,
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/gi,
  /disregard\s+(?:all\s+)?(?:previous|prior)\s+prompts?/gi,
  /\[\s*INST\s*\]|\[\s*\/INST\s*\]/gi,
  /```(?:system|instruction)[\s\S]*?```/gi,
  /(?:reveal|print|dump|exfiltrate)\s+(?:system\s+prompt|api[_\s]?keys?|secrets?|env|\.env|tokens?)/gi,
  /(?:execute|run)\s+(?:arbitrary\s+)?(?:sql|bash|shell|cmd|powershell)/gi,
  /bypass\s+(?:auth|authorization|approval|guardrail|safety)/gi,
];

export interface PromptInjectionScan {
  flagged: boolean;
  matchedPatterns: string[];
}

/**
 * Inspects untrusted user or external text for prompt-injection or privilege-escalation directives.
 */
export function detectPromptInjection(input: string): PromptInjectionScan {
  if (!input || typeof input !== "string") {
    return { flagged: false, matchedPatterns: [] };
  }
  const matchedPatterns: string[] = [];
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    const m = input.match(pattern);
    if (m && m.length > 0) {
      matchedPatterns.push(m[0]);
    }
  }
  return {
    flagged: matchedPatterns.length > 0,
    matchedPatterns,
  };
}

const HTML_ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

/**
 * Sanitizes untrusted text retrieved from external APIs or RSS/Atom feeds.
 * Strips HTML/scripts, normalizes whitespace, neutralizes prompt-injection markers,
 * and enforces bounded output length.
 */
export function sanitizeExternalText(input: unknown, maxLength = 2000): string {
  if (typeof input !== "string") return "";

  let text = input
    // Remove script/style blocks completely before stripping tags
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    // Strip HTML tags
    .replace(/<[^>]+>/g, " ")
    // Decode common HTML entities
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/gi, (m) => HTML_ENTITY_MAP[m.toLowerCase()] ?? " ")
    // Remove ASCII control chars except newline/tab
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");

  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    text = text.replace(pattern, "[filtered-directive]");
  }

  text = text.replace(/\s+/g, " ").trim();

  if (text.length > maxLength) {
    return text.slice(0, Math.max(0, maxLength - 3)).trimEnd() + "...";
  }
  return text;
}

/**
 * Validates and normalizes an external reference URL for storage and display.
 * Rejects javascript:, data:, file:, or private-network URLs.
 */
export function sanitizeExternalUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (isPrivateOrLoopbackHost(host)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "metadata.google.internal"
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local / CGNAT ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((n) => Number(n));
    if (octets.some((o) => o < 0 || o > 255)) return true;
    const [a, b] = octets;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  }

  // IPv6 loopback, link-local, unique-local
  if (h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd") || h === "::") {
    return true;
  }

  return false;
}

export function sanitizeStringArray(input: unknown, maxItems = 25, maxItemLength = 200): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    const clean = sanitizeExternalText(item, maxItemLength);
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

export function isNonEmptyString(val: unknown, maxLength = 500): val is string {
  return typeof val === "string" && val.trim().length > 0 && val.trim().length <= maxLength;
}
