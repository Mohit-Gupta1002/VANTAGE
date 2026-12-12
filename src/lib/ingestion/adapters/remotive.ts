import { getSourceDefinition } from "../registry";
import { parseSafeIsoDate } from "../normalize";
import { safeFetch } from "../../security/network";
import { sanitizeExternalText } from "../../security/sanitize";
import type { AdapterFetchResult, RawIngestedOpportunity, SourceAdapter } from "../types";
import { classifyDomains, inferCategoryFromText } from "./classify";

interface RemotiveJob {
  id?: number | string;
  url?: string;
  title?: string;
  company_name?: string;
  category?: string;
  tags?: string[];
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

interface RemotiveResponse {
  jobs?: RemotiveJob[];
}

export const remotiveAdapter: SourceAdapter = {
  definition: getSourceDefinition("remotive_jobs")!,

  async fetch(): Promise<AdapterFetchResult> {
    const def = this.definition;
    const categories = ["software-dev", "data"];
    const opportunities: RawIngestedOpportunity[] = [];
    const seenIds = new Set<string>();
    let totalLatency = 0;

    for (const cat of categories) {
      const url = `${def.baseUrl}?category=${encodeURIComponent(cat)}&limit=15`;
      const res = await safeFetch(url, {
        sourceId: def.sourceId,
        allowedHosts: def.allowedHosts,
        timeoutMs: def.timeoutMs,
        rateLimitPerMinute: def.rateLimitPerMinute,
      });
      totalLatency += res.latencyMs;

      const parsed = JSON.parse(res.text) as RemotiveResponse;
      const jobs = Array.isArray(parsed.jobs) ? parsed.jobs : [];

      for (const job of jobs) {
        if (!job.title || !job.url) continue;
        const extId = String(job.id ?? job.url);
        if (seenIds.has(extId)) continue;
        seenIds.add(extId);

        const cleanDesc = sanitizeExternalText(job.description, 1000);
        const location = sanitizeExternalText(job.candidate_required_location || "Worldwide Remote", 120);
        const publishedAt = parseSafeIsoDate(job.publication_date);
        const combined = `${job.title} ${(job.tags ?? []).join(" ")} ${cleanDesc}`;
        const isAiOrResearchOrIntern = /\b(ai|ml|machine learning|llm|research|intern|engineer|python|data|backend|systems)\b/i.test(combined);
        if (!isAiOrResearchOrIntern) continue;

        const eligibility: string[] = [];
        if (location) eligibility.push(`Candidate location requirement: ${location}`);
        if (job.job_type) eligibility.push(`Engagement type: ${job.job_type}`);

        opportunities.push({
          sourceId: def.sourceId,
          sourceName: def.name,
          externalId: extId,
          title: `${job.title} — ${job.company_name ?? "Remote Org"}`,
          description: cleanDesc || `Remote ${job.category ?? "Software"} role at ${job.company_name ?? "company"}.`,
          category: inferCategoryFromText(combined, "Career & Skill"),
          domains: classifyDomains(combined, "Artificial Intelligence"),
          tags: ["Remote", cat, ...(job.tags ?? [])].slice(0, 8),
          organization: job.company_name || "Remotive Employer",
          originalSourceUrl: job.url,
          publishedAt,
          deadline: null,
          geography: location,
          remoteAvailability: "remote",
          eligibilityCriteria: eligibility,
          evidenceExcerpts: [
            `Published: ${publishedAt ?? "Recent"} | Location: ${location}${job.salary ? ` | Compensation: ${sanitizeExternalText(job.salary, 80)}` : ""}`,
          ],
          qualityTier: def.qualityTier,
          authorityNote: def.authorityNote,
        });
      }
    }

    return { opportunities, signals: [], latencyMs: totalLatency };
  },
};
