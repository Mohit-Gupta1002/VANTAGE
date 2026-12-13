export interface BrowserNanoProbeResult {
  supported: boolean;
  availability: "available" | "downloadable" | "downloading" | "unavailable";
  reason: string;
}

/**
 * Safely probes Chrome Built-in AI (`LanguageModel` / `window.ai.languageModel`) on the client.
 * Never fabricates Gemini Nano support when running in Node SSR or unsupported browsers.
 */
export async function probeBrowserGeminiNano(): Promise<BrowserNanoProbeResult> {
  if (typeof window === "undefined") {
    return {
      supported: false,
      availability: "unavailable",
      reason: "Server-side environment does not expose browser Chrome Built-in AI.",
    };
  }

  const g = window as unknown as {
    LanguageModel?: { availability?: () => Promise<string> };
    ai?: { languageModel?: { capabilities?: () => Promise<{ available?: string }> } };
  };

  try {
    if (g.LanguageModel && typeof g.LanguageModel.availability === "function") {
      const status = await g.LanguageModel.availability();
      const normalized =
        status === "available" || status === "readily"
          ? "available"
          : status === "downloadable" || status === "after-download"
          ? "downloadable"
          : status === "downloading"
          ? "downloading"
          : "unavailable";
      return {
        supported: normalized === "available",
        availability: normalized,
        reason:
          normalized === "available"
            ? "Chrome Built-in Gemini Nano runtime detected as readily available."
            : `Chrome Built-in AI API present but model status is '${status}'.`,
      };
    }

    if (g.ai?.languageModel && typeof g.ai.languageModel.capabilities === "function") {
      const caps = await g.ai.languageModel.capabilities();
      const status = caps?.available ?? "no";
      const available = status === "readily";
      return {
        supported: available,
        availability: available ? "available" : "unavailable",
        reason: available
          ? "Legacy window.ai.languageModel runtime readily available."
          : `window.ai.languageModel unavailable (${status}).`,
      };
    }
  } catch {
    return {
      supported: false,
      availability: "unavailable",
      reason: "Browser built-in AI API threw during capability inspection.",
    };
  }

  return {
    supported: false,
    availability: "unavailable",
    reason: "Browser does not expose Chrome Prompt API / Gemini Nano.",
  };
}
