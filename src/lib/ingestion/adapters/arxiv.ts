import { getSourceDefinition } from "../registry";
import { parseSafeIsoDate } from "../normalize";
import { safeFetch } from "../../security/network";
import { sanitizeExternalText } from "../../security/sanitize";
import type { AdapterFetchResult, RawIngestedSignal, SourceAdapter } from "../types";

function extractTag(block: string, tag: string): string {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(block);
  return match ? sanitizeExternalText(match[1], 1400) : "";
}

export const arxivAdapter: SourceAdapter = {
  definition: getSourceDefinition("arxiv_ai")!,

  async fetch(): Promise<AdapterFetchResult> {
    const def = this.definition;
    const url = `${def.baseUrl}?search_query=cat:cs.AI+OR+cat:cs.LG&sortBy=submittedDate&sortOrder=descending&max_results=10`;
    const res = await safeFetch(url, {
      sourceId: def.sourceId,
      allowedHosts: def.allowedHosts,
      timeoutMs: def.timeoutMs,
      rateLimitPerMinute: def.rateLimitPerMinute,
    });

    const entries = res.text.match(/<entry>[\s\S]*?<\/entry>/gi) ?? [];
    const signals: RawIngestedSignal[] = [];

    for (const entry of entries) {
      const title = extractTag(entry, "title");
      const summary = extractTag(entry, "summary");
      const idUrl = extractTag(entry, "id");
      const publishedRaw = extractTag(entry, "published");
      if (!title || !idUrl) continue;

      const publishedAt = parseSafeIsoDate(publishedRaw) ?? new Date().toISOString().slice(0, 10);

      signals.push({
        sourceId: def.sourceId,
        sourceName: def.name,
        externalId: idUrl,
        title,
        summary: summary || title,
        domain: "Artificial Intelligence",
        geography: "Global",
        sourceUrl: idUrl,
        publishedAt,
        signalType: "Breakthrough",
        whyItMatters: "Peer-visible arXiv preprint indicating active frontier AI/ML research direction.",
        potentialOpportunities: [
          "Evaluate open implementation or benchmark reproduction for research/product differentiation",
        ],
        evidenceExcerpts: [summary.slice(0, 320)],
        tags: ["arXiv", "AI Research", "Preprint"],
        verificationStatus: "Peer Reviewed",
        evidenceQuality: 86,
      });
    }

    return { opportunities: [], signals, latencyMs: res.latencyMs };
  },
};
