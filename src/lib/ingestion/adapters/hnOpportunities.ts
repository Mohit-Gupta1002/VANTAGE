import { getSourceDefinition } from "../registry";
import { parseSafeIsoDate } from "../normalize";
import { safeFetch } from "../../security/network";
import { sanitizeExternalText, sanitizeExternalUrl } from "../../security/sanitize";
import type {
  AdapterFetchResult,
  RawIngestedOpportunity,
  RawIngestedSignal,
  SourceAdapter,
} from "../types";
import { classifyDomains, classifyRemoteAvailability, inferCategoryFromText } from "./classify";

interface HnHit {
  objectID?: string;
  title?: string;
  url?: string;
  author?: string;
  points?: number;
  num_comments?: number;
  created_at?: string;
}

interface HnResponse {
  hits?: HnHit[];
}

export const hnOpportunitiesAdapter: SourceAdapter = {
  definition: getSourceDefinition("hn_opportunities")!,

  async fetch(): Promise<AdapterFetchResult> {
    const def = this.definition;
    const sixMonthsAgoSec = Math.floor((Date.now() - 180 * 86_400_000) / 1000);
    const queries = [
      "fellowship grant",
      "hackathon",
      "Bengaluru startup",
      "AI internship",
    ];

    const opportunities: RawIngestedOpportunity[] = [];
    const signals: RawIngestedSignal[] = [];
    let totalLatency = 0;
    const seenIds = new Set<string>();

    for (const q of queries) {
      const url = `https://hn.algolia.com/api/v1/search?tags=story&query=${encodeURIComponent(q)}&numericFilters=${encodeURIComponent(`created_at_i>${sixMonthsAgoSec}`)}&hitsPerPage=8`;
      const res = await safeFetch(url, {
        sourceId: def.sourceId,
        allowedHosts: def.allowedHosts,
        timeoutMs: def.timeoutMs,
        rateLimitPerMinute: def.rateLimitPerMinute,
      });
      totalLatency += res.latencyMs;

      const parsed = JSON.parse(res.text) as HnResponse;
      const hits = Array.isArray(parsed.hits) ? parsed.hits : [];

      for (const hit of hits) {
        if (!hit.objectID || !hit.title || seenIds.has(hit.objectID)) continue;
        seenIds.add(hit.objectID);

        const cleanTitle = sanitizeExternalText(hit.title, 200);
        // Filter out unrelated crime/tabloid news stories
        if (/\b(murder|crime|arrested|police|cops|killed|homicide)\b/i.test(cleanTitle)) {
          continue;
        }
        const hnDiscussionUrl = `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.objectID)}`;
        const externalUrl = sanitizeExternalUrl(hit.url) ?? hnDiscussionUrl;
        const publishedAt = parseSafeIsoDate(hit.created_at);
        const geo =
          /\b(bengaluru|bangalore|india)\b/i.test(cleanTitle)
            ? "India / Bengaluru"
            : /\b(remote|global|worldwide)\b/i.test(cleanTitle)
            ? "Global / Remote"
            : "Global";

        const isDirectOpportunity = /\b(fellowship|grant|hackathon|internship|intern|incubator|applications|apply|cfp|cohort|residency)\b/i.test(
          cleanTitle
        );

        if (isDirectOpportunity) {
          opportunities.push({
            sourceId: def.sourceId,
            sourceName: def.name,
            externalId: hit.objectID,
            title: cleanTitle,
            description: `Recent program/opportunity surfaced on Hacker News (${hit.points ?? 0} points, ${hit.num_comments ?? 0} comments). Verify active dates and eligibility at primary source.`,
            category: inferCategoryFromText(cleanTitle, "Competitions & Grants"),
            domains: classifyDomains(cleanTitle, "Startups & VC"),
            tags: ["Hacker News", geo.includes("India") ? "India" : "Community"],
            organization: hit.author ? `HN submitter (${hit.author})` : "Hacker News Community",
            originalSourceUrl: externalUrl,
            publishedAt,
            deadline: null,
            geography: geo,
            remoteAvailability: classifyRemoteAvailability(cleanTitle),
            eligibilityCriteria: [],
            evidenceExcerpts: [
              `HN discussion (${hit.points ?? 0} pts, ${hit.num_comments ?? 0} comments): ${hnDiscussionUrl}`,
            ],
            qualityTier: def.qualityTier,
            authorityNote: def.authorityNote,
          });
        } else {
          signals.push({
            sourceId: def.sourceId,
            sourceName: def.name,
            externalId: hit.objectID,
            title: cleanTitle,
            summary: `Recent community signal surfaced on Hacker News (${hit.points ?? 0} points, ${hit.num_comments ?? 0} comments).`,
            domain: classifyDomains(cleanTitle, "Startups & VC")[0],
            geography: geo,
            sourceUrl: externalUrl,
            publishedAt: publishedAt ?? new Date().toISOString().slice(0, 10),
            signalType: "Adoption Shift",
            whyItMatters: "Recent engineering/founder discussion indicating emerging ecosystem momentum.",
            potentialOpportunities: ["Investigate underlying technology or ecosystem shift at source URL"],
            evidenceExcerpts: [`HN Thread: ${hnDiscussionUrl}`],
            tags: ["Hacker News", geo],
            verificationStatus: "Market Signal",
            evidenceQuality: (hit.points ?? 0) >= 50 ? 68 : 55,
          });
        }
      }
    }

    return { opportunities, signals, latencyMs: totalLatency };
  },
};
