import { getSourceDefinition } from "../registry";
import { parseEndDateFromRange } from "../normalize";
import { safeFetch } from "../../security/network";
import { sanitizeExternalText } from "../../security/sanitize";
import type { AdapterFetchResult, RawIngestedOpportunity, SourceAdapter } from "../types";
import { classifyDomains, classifyRemoteAvailability } from "./classify";

interface DevpostHackathon {
  id?: number | string;
  title?: string;
  displayed_location?: { location?: string };
  open_state?: string;
  url?: string;
  time_left_to_submission?: string;
  submission_period_dates?: string;
  themes?: Array<{ name?: string }>;
  prize_amount?: string;
  registrations_count?: number;
  organization_name?: string;
  invite_only?: boolean;
  eligibility_requirement_invite_only_description?: string | null;
}

interface DevpostApiResponse {
  hackathons?: DevpostHackathon[];
}

export const devpostAdapter: SourceAdapter = {
  definition: getSourceDefinition("devpost_hackathons")!,

  async fetch(): Promise<AdapterFetchResult> {
    const def = this.definition;
    const url = `${def.baseUrl}?status[]=upcoming&status[]=open&per_page=20`;
    const res = await safeFetch(url, {
      sourceId: def.sourceId,
      allowedHosts: def.allowedHosts,
      timeoutMs: def.timeoutMs,
      rateLimitPerMinute: def.rateLimitPerMinute,
    });

    const parsed = JSON.parse(res.text) as DevpostApiResponse;
    const items = Array.isArray(parsed.hackathons) ? parsed.hackathons : [];
    const opportunities: RawIngestedOpportunity[] = [];

    for (const item of items) {
      if (!item.title || !item.url) continue;
      const themes = (item.themes ?? []).map((t) => t.name).filter((n): n is string => Boolean(n));
      const location = sanitizeExternalText(item.displayed_location?.location || "Online", 100);
      const prizeText = sanitizeExternalText(item.prize_amount || "", 80);
      const deadline = parseEndDateFromRange(item.submission_period_dates);
      const eligibility: string[] = [];
      if (item.invite_only) {
        eligibility.push(
          sanitizeExternalText(item.eligibility_requirement_invite_only_description, 200) ||
            "Invite-only participation"
        );
      }
      const descParts = [
        `${item.open_state ? `Status: ${item.open_state}. ` : ""}${item.submission_period_dates ? `Submission window: ${item.submission_period_dates}. ` : ""}`,
        prizeText ? `Stated prize pool: ${prizeText}. ` : "",
        themes.length > 0 ? `Themes: ${themes.join(", ")}.` : "",
      ]
        .join("")
        .trim();

      const combinedText = `${item.title} ${themes.join(" ")} ${location}`;
      opportunities.push({
        sourceId: def.sourceId,
        sourceName: def.name,
        externalId: String(item.id ?? item.url),
        title: item.title,
        description: descParts || `Hackathon hosted on Devpost (${location}).`,
        category: "Competitions & Grants",
        domains: classifyDomains(combinedText, "Competitions & Grants"),
        tags: ["Hackathon", "Developer Event", ...themes].slice(0, 8),
        organization: item.organization_name || "Devpost Organizer",
        originalSourceUrl: item.url,
        publishedAt: null,
        deadline,
        geography: location === "Online" ? "Global (Online)" : location,
        remoteAvailability: classifyRemoteAvailability(location, location.toLowerCase().includes("online")),
        eligibilityCriteria: eligibility,
        evidenceExcerpts: [
          `${item.submission_period_dates ? `Submission window: ${item.submission_period_dates}` : "Open hackathon listing"}${prizeText ? ` | Prize: ${prizeText}` : ""}${item.registrations_count ? ` | ${item.registrations_count} registered` : ""}`,
        ],
        qualityTier: def.qualityTier,
        authorityNote: def.authorityNote,
        nextStepHint: `Inspect rules, judging criteria, and team requirements at ${item.url}.`,
      });
    }

    return { opportunities, signals: [], latencyMs: res.latencyMs };
  },
};
