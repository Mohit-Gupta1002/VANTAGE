import { getSourceDefinition } from "../registry";
import { parseSafeIsoDate } from "../normalize";
import { safeFetch } from "../../security/network";
import { sanitizeExternalText } from "../../security/sanitize";
import type { AdapterFetchResult, RawIngestedSignal, SourceAdapter } from "../types";

interface HfPaperEntry {
  paper?: {
    id?: string;
    title?: string;
    summary?: string;
    upvotes?: number;
    publishedAt?: string;
  };
  title?: string;
  summary?: string;
  publishedAt?: string;
}

export const hfPapersAdapter: SourceAdapter = {
  definition: getSourceDefinition("hf_daily_papers")!,

  async fetch(): Promise<AdapterFetchResult> {
    const def = this.definition;
    const res = await safeFetch(def.baseUrl, {
      sourceId: def.sourceId,
      allowedHosts: def.allowedHosts,
      timeoutMs: def.timeoutMs,
      rateLimitPerMinute: def.rateLimitPerMinute,
    });

    const parsed = JSON.parse(res.text) as HfPaperEntry[];
    const items = Array.isArray(parsed) ? parsed.slice(0, 10) : [];
    const signals: RawIngestedSignal[] = [];

    for (const item of items) {
      const paper = item.paper ?? {};
      const paperId = paper.id;
      const title = sanitizeExternalText(paper.title ?? item.title, 220);
      const summary = sanitizeExternalText(paper.summary ?? item.summary, 1200);
      if (!paperId || !title) continue;

      const paperUrl = `https://huggingface.co/papers/${encodeURIComponent(paperId)}`;
      const publishedAt =
        parseSafeIsoDate(paper.publishedAt ?? item.publishedAt) ??
        new Date().toISOString().slice(0, 10);

      signals.push({
        sourceId: def.sourceId,
        sourceName: def.name,
        externalId: paperId,
        title,
        summary: summary || title,
        domain: "Artificial Intelligence",
        geography: "Global",
        sourceUrl: paperUrl,
        publishedAt,
        signalType: "Breakthrough",
        whyItMatters: `Curated on Hugging Face Daily Papers${paper.upvotes ? ` (${paper.upvotes} community upvotes)` : ""}, signaling high practitioner interest.`,
        potentialOpportunities: [
          "Track emerging open-source model weights, eval datasets, or agentic tooling",
        ],
        evidenceExcerpts: [summary.slice(0, 300)],
        tags: ["Hugging Face", "Daily Papers", "AI/ML"],
        verificationStatus: "Peer Reviewed",
        evidenceQuality: 84,
      });
    }

    return { opportunities: [], signals, latencyMs: res.latencyMs };
  },
};
