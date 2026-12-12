import { getSourceDefinition } from "../registry";
import { parseSafeIsoDate } from "../normalize";
import { safeFetch } from "../../security/network";
import type { AdapterFetchResult, RawIngestedOpportunity, SourceAdapter } from "../types";
import { classifyDomains } from "./classify";

interface GrantsGovHit {
  id?: string;
  number?: string;
  title?: string;
  agencyCode?: string;
  agency?: string;
  openDate?: string;
  closeDate?: string;
  oppStatus?: string;
  docType?: string;
  cfdaList?: string[];
}

interface GrantsGovResponse {
  errorcode?: number;
  data?: {
    oppHits?: GrantsGovHit[];
  };
}

export const grantsGovAdapter: SourceAdapter = {
  definition: getSourceDefinition("grants_gov")!,

  async fetch(): Promise<AdapterFetchResult> {
    const def = this.definition;
    const keywords = [
      "artificial intelligence fellowship innovation",
      "undergraduate research REU",
    ];

    const opportunities: RawIngestedOpportunity[] = [];
    const seenIds = new Set<string>();
    let totalLatency = 0;

    for (const keyword of keywords) {
      const res = await safeFetch(def.baseUrl, {
        sourceId: def.sourceId,
        allowedHosts: def.allowedHosts,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: 10,
          keyword,
          oppStatuses: "posted",
        }),
        timeoutMs: def.timeoutMs,
        rateLimitPerMinute: def.rateLimitPerMinute,
      });
      totalLatency += res.latencyMs;

      const parsed = JSON.parse(res.text) as GrantsGovResponse;
      const hits = Array.isArray(parsed.data?.oppHits) ? parsed.data.oppHits : [];

      for (const hit of hits) {
        if (!hit.id || !hit.title || seenIds.has(hit.id)) continue;
        seenIds.add(hit.id);

        const detailUrl = `https://www.grants.gov/search-results-detail/${encodeURIComponent(hit.id)}`;
        const publishedAt = parseSafeIsoDate(hit.openDate);
        const deadline = parseSafeIsoDate(hit.closeDate);
        const agency = hit.agency || hit.agencyCode || "US Federal Agency";
        const numberLabel = hit.number ? `Solicitation #${hit.number}` : "Federal grant solicitation";
        const isUndergrad = /undergraduate|reu/i.test(hit.title);

        opportunities.push({
          sourceId: def.sourceId,
          sourceName: def.name,
          externalId: hit.id,
          title: hit.title,
          description: `${numberLabel} issued by ${agency}. Status: ${hit.oppStatus ?? "posted"}.${deadline ? ` Close date: ${deadline}.` : ""}`,
          category: "Competitions & Grants",
          domains: classifyDomains(
            `${hit.title} ${agency}${isUndergrad ? " education fellowship research" : ""}`,
            "Competitions & Grants"
          ),
          tags: [
            "Federal Grant",
            hit.agencyCode || "Grant",
            ...(isUndergrad ? ["Undergraduate", "Research"] : []),
            ...(hit.cfdaList ?? []).slice(0, 2),
          ].filter(Boolean),
          organization: agency,
          originalSourceUrl: detailUrl,
          publishedAt,
          deadline,
          geography: "United States (Institutional / Research)",
          remoteAvailability: "unknown",
          eligibilityCriteria: [
            `Federal solicitation (${numberLabel}) — verify domestic entity / university / student eligibility at Grants.gov.`,
          ],
          evidenceExcerpts: [
            `${numberLabel} | Agency: ${agency}${publishedAt ? ` | Opened: ${publishedAt}` : ""}${deadline ? ` | Closes: ${deadline}` : ""}`,
          ],
          qualityTier: def.qualityTier,
          authorityNote: def.authorityNote,
          nextStepHint: `Review full NOFO and applicant eligibility table at ${detailUrl}.`,
        });
      }
    }

    return { opportunities, signals: [], latencyMs: totalLatency };
  },
};
