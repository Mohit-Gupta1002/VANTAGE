import { getSourceDefinition } from "../registry";
import { parseSafeIsoDate } from "../normalize";
import { safeFetch } from "../../security/network";
import type { AdapterFetchResult, RawIngestedOpportunity, SourceAdapter } from "../types";
import { classifyDomains } from "./classify";

interface ConfsTechItem {
  name?: string;
  url?: string;
  startDate?: string;
  endDate?: string;
  city?: string;
  country?: string;
  online?: boolean;
  cfpUrl?: string;
  cfpEndDate?: string;
  topics?: string[];
}

export const confsTechAdapter: SourceAdapter = {
  definition: getSourceDefinition("confs_tech")!,

  async fetch(): Promise<AdapterFetchResult> {
    const def = this.definition;
    const feeds = [
      { year: "2026", cat: "data" },
      { year: "2026", cat: "python" },
      { year: "2026", cat: "general" },
      { year: "2027", cat: "general" },
      { year: "2027", cat: "data" },
    ];

    const opportunities: RawIngestedOpportunity[] = [];
    let totalLatency = 0;

    for (const feed of feeds) {
      const feedUrl = `${def.baseUrl}/${feed.year}/${feed.cat}.json`;
      try {
        const res = await safeFetch(feedUrl, {
          sourceId: def.sourceId,
          allowedHosts: def.allowedHosts,
          timeoutMs: def.timeoutMs,
          rateLimitPerMinute: def.rateLimitPerMinute,
        });
        totalLatency += res.latencyMs;

        const items = JSON.parse(res.text) as ConfsTechItem[];
        if (!Array.isArray(items)) continue;

        const nowMs = Date.now();
        const isIndiaItem = (c: ConfsTechItem) =>
          (c.country ?? "").toLowerCase() === "india" ||
          (c.city ?? "").toLowerCase().includes("bengaluru") ||
          (c.city ?? "").toLowerCase().includes("bangalore");

        const relevant = items
          .filter((c) => {
            if (!c.name || !c.url) return false;
            const endMs = c.endDate ? Date.parse(c.endDate) : NaN;
            const cfpMs = c.cfpEndDate ? Date.parse(c.cfpEndDate) : NaN;
            const isUpcomingOrRecent =
              (!Number.isNaN(endMs) && endMs >= nowMs - 7 * 86_400_000) ||
              (!Number.isNaN(cfpMs) && cfpMs >= nowMs);
            return isIndiaItem(c) || isUpcomingOrRecent || Boolean(c.online);
          })
          .sort((a, b) => {
            // Prioritize upcoming events first, and India/Bengaluru events within upcoming
            const aEnd = a.endDate ? Date.parse(a.endDate) : 0;
            const bEnd = b.endDate ? Date.parse(b.endDate) : 0;
            const aUpcoming = aEnd >= nowMs ? 1 : 0;
            const bUpcoming = bEnd >= nowMs ? 1 : 0;
            if (aUpcoming !== bUpcoming) return bUpcoming - aUpcoming;
            const aIndia = isIndiaItem(a) ? 1 : 0;
            const bIndia = isIndiaItem(b) ? 1 : 0;
            if (aIndia !== bIndia) return bIndia - aIndia;
            return bEnd - aEnd;
          });

        for (const conf of relevant.slice(0, 12)) {
          if (!conf.name || !conf.url) continue;
          const location = conf.online
            ? conf.city
              ? `${conf.city}, ${conf.country ?? ""} (Hybrid/Online)`.trim()
              : "Global (Online)"
            : [conf.city, conf.country].filter(Boolean).join(", ") || "International";

          const cfpDeadline = parseSafeIsoDate(conf.cfpEndDate);
          const eventStart = parseSafeIsoDate(conf.startDate);
          const deadline = cfpDeadline ?? eventStart;

          opportunities.push({
            sourceId: def.sourceId,
            sourceName: def.name,
            externalId: `${feed.year}-${feed.cat}-${conf.name}-${conf.url}`,
            title: `${conf.name} (${feed.year} Developer Conference)`,
            description: `Developer conference (${feed.cat.toUpperCase()} track) in ${location}. Dates: ${conf.startDate ?? "TBD"} to ${conf.endDate ?? "TBD"}.${cfpDeadline ? ` Call for Proposals closes ${cfpDeadline}.` : ""}`,
            category: "Career & Skill",
            domains: classifyDomains(
              `${conf.name} ${feed.cat} ${(conf.topics ?? []).join(" ")}`,
              "Artificial Intelligence"
            ),
            tags: ["Conference", "Developer Event", feed.cat, ...(conf.topics ?? [])].slice(0, 7),
            organization: conf.name,
            originalSourceUrl: conf.url,
            publishedAt: null,
            deadline,
            geography: location,
            remoteAvailability: conf.online ? "remote" : "onsite",
            eligibilityCriteria: cfpDeadline
              ? [`Open Call for Proposals (CFP) closes ${cfpDeadline}${conf.cfpUrl ? ` (${conf.cfpUrl})` : ""}`]
              : [],
            evidenceExcerpts: [
              `Event dates: ${conf.startDate ?? "Unknown"} – ${conf.endDate ?? "Unknown"} | Location: ${location}${cfpDeadline ? ` | CFP Deadline: ${cfpDeadline}` : ""}`,
            ],
            qualityTier: def.qualityTier,
            authorityNote: def.authorityNote,
            nextStepHint: cfpDeadline
              ? `Draft a technical talk proposal before CFP closes (${cfpDeadline}).`
              : `Check attendee/scholarship registration details at ${conf.url}.`,
          });
        }
      } catch {
        // Individual conference category file may 404; continue remaining feeds
      }
    }

    return { opportunities, signals: [], latencyMs: totalLatency };
  },
};
