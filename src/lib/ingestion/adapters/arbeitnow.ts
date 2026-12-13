import { getSourceDefinition } from "../registry";
import { safeFetch } from "../../security/network";
import { sanitizeExternalText } from "../../security/sanitize";
import type { AdapterFetchResult, RawIngestedOpportunity, SourceAdapter } from "../types";
import { classifyDomains, classifyRemoteAvailability, inferCategoryFromText } from "./classify";

interface ArbeitnowJob {
  slug?: string;
  company_name?: string;
  title?: string;
  description?: string;
  remote?: boolean;
  url?: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number;
}

interface ArbeitnowResponse {
  data?: ArbeitnowJob[];
}

export const arbeitnowAdapter: SourceAdapter = {
  definition: getSourceDefinition("arbeitnow_jobs")!,

  async fetch(): Promise<AdapterFetchResult> {
    const def = this.definition;
    const res = await safeFetch(def.baseUrl, {
      sourceId: def.sourceId,
      allowedHosts: def.allowedHosts,
      timeoutMs: def.timeoutMs,
      rateLimitPerMinute: def.rateLimitPerMinute,
    });

    const parsed = JSON.parse(res.text) as ArbeitnowResponse;
    const jobs = Array.isArray(parsed.data) ? parsed.data : [];
    const opportunities: RawIngestedOpportunity[] = [];

    // Filter for AI/ML, research, tech internships, or remote tech roles
    const matching = jobs.filter((job) => {
      const blob = `${job.title ?? ""} ${(job.tags ?? []).join(" ")} ${(job.job_types ?? []).join(" ")}`.toLowerCase();
      return (
        job.remote === true ||
        /\b(ai|ml|machine learning|research|data|llm|python|typescript|software|developer|engineer)\b/.test(blob)
      );
    });

    for (const job of matching.slice(0, 15)) {
      if (!job.title || !job.url) continue;
      const cleanDesc = sanitizeExternalText(job.description, 1000);
      const location = sanitizeExternalText(job.location || (job.remote ? "Remote" : "International"), 100);
      const publishedAt = job.created_at
        ? new Date(job.created_at * 1000).toISOString().slice(0, 10)
        : null;
      const combined = `${job.title} ${(job.tags ?? []).join(" ")} ${cleanDesc}`;

      const eligibility: string[] = [];
      if (job.job_types && job.job_types.length > 0) {
        eligibility.push(`Role type: ${job.job_types.join(", ")}`);
      }
      if (location) {
        eligibility.push(`Location: ${location}${job.remote ? " (Remote eligible)" : ""}`);
      }

      opportunities.push({
        sourceId: def.sourceId,
        sourceName: def.name,
        externalId: job.slug || job.url,
        title: `${job.title} — ${job.company_name ?? "Employer"}`,
        description: cleanDesc || job.title,
        category: inferCategoryFromText(combined, "Career & Skill"),
        domains: classifyDomains(combined, "Artificial Intelligence"),
        tags: [...(job.tags ?? []), ...(job.remote ? ["Remote"] : [])].slice(0, 8),
        organization: job.company_name || "Arbeitnow Employer",
        originalSourceUrl: job.url,
        publishedAt,
        deadline: null,
        geography: job.remote ? `${location} / Remote` : location,
        remoteAvailability: classifyRemoteAvailability(location, job.remote),
        eligibilityCriteria: eligibility,
        evidenceExcerpts: [
          `Posted: ${publishedAt ?? "Recent"} | Remote: ${job.remote ? "Yes" : "No"} | Location: ${location}`,
        ],
        qualityTier: def.qualityTier,
        authorityNote: def.authorityNote,
      });
    }

    return { opportunities, signals: [], latencyMs: res.latencyMs };
  },
};
