import crypto from "node:crypto";
import type {
  DataFreshness,
  DomainType,
  IntelligenceSignal,
  Opportunity,
  OpportunityCategory,
  SourceQualityIndicators,
} from "../../types/index";
import { calculateOpportunityScore } from "../scoring";
import {
  sanitizeExternalText,
  sanitizeExternalUrl,
  sanitizeStringArray,
} from "../security/sanitize";
import type { RawIngestedOpportunity, RawIngestedSignal } from "./types";

const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "ref",
  "fbclid",
  "gclid",
]);

export function canonicalizeUrl(rawUrl: string): string {
  const clean = sanitizeExternalUrl(rawUrl);
  if (!clean) return rawUrl.trim();
  const parsed = new URL(clean);
  parsed.hash = "";
  for (const key of Array.from(parsed.searchParams.keys())) {
    if (TRACKING_PARAMS.has(key.toLowerCase())) {
      parsed.searchParams.delete(key);
    }
  }
  parsed.searchParams.sort();
  let normalized = parsed.toString();
  if (normalized.endsWith("/") && parsed.pathname !== "/") {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

export function normalizeTextKey(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function computeStableId(prefix: "opp" | "sig", canonicalKey: string): string {
  const digest = crypto.createHash("sha256").update(canonicalKey).digest("hex").slice(0, 12);
  return `${prefix}-live-${digest}`;
}

export function computeContentFingerprint(parts: Array<string | null | undefined>): string {
  const joined = parts.map((p) => (p ?? "").trim()).join("|");
  return crypto.createHash("sha256").update(joined).digest("hex").slice(0, 16);
}

/**
 * Parses an ISO date or common human date string (e.g. "Dec 22, 2026", "2026-12-31")
 * into YYYY-MM-DD or ISO date. Returns null if unparseable; never fabricates dates.
 */
export function parseSafeIsoDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Reject vague strings like "Ongoing", "Rolling", "TBD"
  if (/^(tbd|tba|rolling|ongoing|unknown|none|n\/a)$/i.test(trimmed)) {
    return null;
  }

  // Handle YYYY-MM-DD directly without timezone shift
  const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoDateOnly) {
    const year = Number(isoDateOnly[1]);
    if (year < 2000 || year > 2040) return null;
    const ts = Date.parse(`${trimmed}T00:00:00Z`);
    return Number.isNaN(ts) ? null : trimmed;
  }

  // Handle MM/DD/YYYY (common in Grants.gov)
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (mdy) {
    const [, m, d, y] = mdy;
    const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    const parsed = Date.parse(`${iso}T00:00:00Z`);
    return Number.isNaN(parsed) ? null : iso;
  }

  // If string has explicit ISO timestamp / timezone, use UTC date; otherwise preserve local calendar date
  const hasExplicitTimeOrTz = /[T\s]\d{2}:\d{2}|Z|[+-]\d{2}:?\d{2}$/i.test(trimmed);
  const ts = Date.parse(trimmed);
  if (Number.isNaN(ts)) return null;
  const d = new Date(ts);
  if (hasExplicitTimeOrTz) {
    const year = d.getUTCFullYear();
    if (year < 2000 || year > 2040) return null;
    return d.toISOString().slice(0, 10);
  }
  const year = d.getFullYear();
  if (year < 2000 || year > 2040) return null;
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Extracts a closing date from a date range like "Oct 27 - Dec 22, 2026" or "Nov 1 - Dec 5, 2026".
 */
export function parseEndDateFromRange(rawRange: unknown): string | null {
  if (typeof rawRange !== "string") return null;
  const trimmed = rawRange.trim();
  if (!trimmed) return null;

  // Pattern: "Month Day - Month Day, Year" or "Month Day, Year - Month Day, Year"
  const parts = trimmed.split(/\s+[-–—]\s+/);
  if (parts.length === 2) {
    const endPart = parts[1].trim();
    const direct = parseSafeIsoDate(endPart);
    if (direct) return direct;

    // Maybe endPart lacks year while startPart or endPart has year? Try appending year if found
    const yearMatch = /\b(20\d{2})\b/.exec(trimmed);
    if (yearMatch && !/\b20\d{2}\b/.test(endPart)) {
      return parseSafeIsoDate(`${endPart}, ${yearMatch[1]}`);
    }
  }
  return parseSafeIsoDate(trimmed);
}

function inferTimeHorizon(deadline: string | null, category: OpportunityCategory): Opportunity["timeHorizon"] {
  if (deadline) {
    const daysLeft = (Date.parse(deadline) - Date.now()) / 86_400_000;
    if (daysLeft <= 365) return "6-12 months";
    if (daysLeft <= 730) return "1-2 years";
    return "3-5 years";
  }
  if (category === "Competitions & Grants" || category === "Career & Skill") {
    return "6-12 months";
  }
  return "1-2 years";
}

function buildQualityIndicators(raw: RawIngestedOpportunity, cleanUrl: string): SourceQualityIndicators {
  return {
    tier: raw.qualityTier,
    hasDirectUrl: Boolean(cleanUrl),
    hasKnownDeadline: Boolean(raw.deadline),
    hasExplicitEligibility: raw.eligibilityCriteria.length > 0,
    citationCount: 1,
    domainAuthorityNote: raw.authorityNote,
  };
}

function scoreIngestedOpportunity(
  raw: RawIngestedOpportunity,
  quality: SourceQualityIndicators,
  isExpired: boolean
) {
  let evidenceQuality = 55;
  if (quality.tier === "primary_official") evidenceQuality = 88;
  else if (quality.tier === "verified_aggregator") evidenceQuality = 74;
  else if (quality.tier === "community_signal") evidenceQuality = 58;

  if (quality.hasKnownDeadline) evidenceQuality += 5;
  if (quality.hasExplicitEligibility) evidenceQuality += 5;
  if (raw.evidenceExcerpts.length > 0) evidenceQuality += 4;
  if (!raw.publishedAt) evidenceQuality -= 5;
  evidenceQuality = Math.max(35, Math.min(96, evidenceQuality));

  const problemStrength =
    raw.category === "Competitions & Grants"
      ? 78
      : raw.category === "Research & Innovation"
      ? 80
      : raw.category === "Career & Skill"
      ? 74
      : 72;

  let timingMomentum = 72;
  if (isExpired) {
    timingMomentum = 20;
  } else if (raw.deadline) {
    const daysLeft = (Date.parse(raw.deadline) - Date.now()) / 86_400_000;
    if (daysLeft >= 0 && daysLeft <= 21) timingMomentum = 90;
    else if (daysLeft <= 60) timingMomentum = 82;
    else timingMomentum = 74;
  }

  const feasibility =
    raw.remoteAvailability === "remote"
      ? 82
      : raw.category === "Competitions & Grants"
      ? 75
      : 68;

  const valueCreation =
    raw.category === "Competitions & Grants"
      ? 80
      : raw.category === "Startup & Business"
      ? 84
      : 76;

  const strategicDifferentiation =
    raw.domains.length >= 2 ? 78 : 70;

  return calculateOpportunityScore({
    evidenceQuality,
    problemStrength,
    timingMomentum,
    feasibility,
    valueCreation,
    strategicDifferentiation,
    sourceCount: 1,
    dimensionReasoning: {
      evidenceQuality: `${raw.sourceName} (${quality.tier.replace("_", " ")})${quality.hasKnownDeadline ? ", verified deadline" : ", deadline unknown"}${quality.hasExplicitEligibility ? ", explicit eligibility" : ""}.`,
      problemStrength: `Categorized under ${raw.category} across ${raw.domains.join(", ")}.`,
      timingMomentum: isExpired
        ? `Deadline (${raw.deadline}) has passed; retained for historical reference.`
        : raw.deadline
        ? `Active deadline: ${raw.deadline}.`
        : "Published recently; closing deadline not explicitly stated by source.",
      feasibility: `Delivery mode: ${raw.remoteAvailability}; location: ${raw.geography}.`,
      valueCreation: `Direct real-world opportunity offered by ${raw.organization}.`,
      strategicDifferentiation: `Cross-tagged capabilities: ${raw.tags.slice(0, 4).join(", ") || "General tech"}.`,
    },
  });
}

export function normalizeOpportunity(
  raw: RawIngestedOpportunity,
  nowIso = new Date().toISOString()
): Opportunity | null {
  const cleanTitle = sanitizeExternalText(raw.title, 220);
  const cleanDesc = sanitizeExternalText(raw.description, 1600);
  const cleanOrg = sanitizeExternalText(raw.organization, 140) || raw.sourceName;
  const cleanUrl = sanitizeExternalUrl(raw.originalSourceUrl);

  if (!cleanTitle || cleanTitle.length < 4 || !cleanUrl) {
    return null;
  }

  const canonicalUrl = canonicalizeUrl(cleanUrl);
  const canonicalKey = `${raw.sourceId}:${canonicalUrl}|${normalizeTextKey(cleanTitle)}|${normalizeTextKey(cleanOrg)}`;
  const id = computeStableId("opp", canonicalKey);

  const publishedAt = parseSafeIsoDate(raw.publishedAt);
  const deadline = parseSafeIsoDate(raw.deadline);
  const isExpired = Boolean(deadline && Date.parse(deadline) < Date.parse(nowIso.slice(0, 10)));
  const freshnessStatus: DataFreshness = isExpired ? "expired" : "live";

  const cleanTags = sanitizeStringArray(raw.tags, 12, 60);
  const cleanEligibility = sanitizeStringArray(raw.eligibilityCriteria, 10, 240);
  const cleanExcerpts = sanitizeStringArray(raw.evidenceExcerpts, 5, 400);
  const cleanGeography = sanitizeExternalText(raw.geography, 120) || "Unknown";

  const sanitizedRaw: RawIngestedOpportunity = {
    ...raw,
    title: cleanTitle,
    description: cleanDesc || cleanTitle,
    organization: cleanOrg,
    originalSourceUrl: canonicalUrl,
    publishedAt,
    deadline,
    geography: cleanGeography,
    tags: cleanTags,
    eligibilityCriteria: cleanEligibility,
    evidenceExcerpts: cleanExcerpts,
  };

  const quality = buildQualityIndicators(sanitizedRaw, canonicalUrl);
  const scores = scoreIngestedOpportunity(sanitizedRaw, quality, isExpired);
  const contentFingerprint = computeContentFingerprint([
    cleanTitle,
    cleanDesc,
    cleanOrg,
    deadline,
    cleanGeography,
    cleanEligibility.join(","),
  ]);

  const dataGaps: string[] = [];
  if (!deadline) dataGaps.push("Application or submission deadline not specified in source payload.");
  if (cleanEligibility.length === 0) dataGaps.push("Formal eligibility criteria not stated; verify directly at source URL.");
  if (raw.remoteAvailability === "unknown") dataGaps.push("Remote vs onsite availability not explicitly specified.");

  const confidenceLevel: Opportunity["evidence"]["confidenceLevel"] =
    scores.isInsufficientEvidence
      ? "Insufficient"
      : scores.evidenceQuality >= 80
      ? "High"
      : scores.evidenceQuality >= 60
      ? "Medium"
      : "Low";

  const domains: DomainType[] = raw.domains.length > 0 ? raw.domains : ["Artificial Intelligence"];

  return {
    id,
    title: cleanTitle,
    summary: cleanDesc || `${cleanTitle} — offered by ${cleanOrg}.`,
    category: raw.category,
    domains,
    domainTags: cleanTags,
    organization: cleanOrg,
    originalSourceUrl: canonicalUrl,
    sourceId: raw.sourceId,
    sourceName: raw.sourceName,
    publishedAt,
    deadline,
    geography: cleanGeography,
    remoteAvailability: raw.remoteAvailability,
    eligibilityCriteria: cleanEligibility,
    evidenceExcerpts: cleanExcerpts.length > 0 ? cleanExcerpts : [cleanDesc.slice(0, 260)].filter(Boolean),
    retrievedAt: nowIso,
    lastVerifiedAt: nowIso,
    freshnessStatus,
    isExpired,
    sourceQualityIndicators: quality,
    canonicalKey,
    contentFingerprint,
    timeHorizon: inferTimeHorizon(deadline, raw.category),
    whyItMatters: {
      underlyingChange: `Verified live ${raw.category.toLowerCase()} listing retrieved from ${raw.sourceName}.`,
      historicalContext: `Sourced directly from ${raw.sourceName} (${quality.tier.replace("_", " ")}).`,
      currentSignals: cleanExcerpts.length > 0 ? cleanExcerpts : [`Active listing published by ${cleanOrg}.`],
      futureImplications: deadline
        ? `Action window closes ${deadline}; evaluate fit before deadline.`
        : "Monitor source URL for timeline updates and cohort announcements.",
    },
    evidence: {
      supportingSources: [
        {
          title: cleanTitle,
          url: canonicalUrl,
          publisher: cleanOrg,
          date: publishedAt ?? nowIso.slice(0, 10),
          quote: cleanExcerpts[0],
        },
      ],
      counterEvidence: [
        ...(isExpired ? [`Submission deadline (${deadline}) has already passed.`] : []),
        "Verify current cohort availability and full terms directly on the primary source link before applying.",
      ],
      assumptions: [
        "Source listing accurately reflects current program capacity and rules.",
      ],
      dataGaps,
      confidenceLevel,
    },
    valueCapture: {
      whoBenefits: [`Candidates/builders aligned with ${domains.join(" & ")}`],
      businessModelsOrCareerPathways: [raw.category],
      requiredSkillsAndResources: cleanTags.length > 0 ? cleanTags : domains,
      potentialBarriers: cleanEligibility.length > 0 ? cleanEligibility : ["Check source eligibility rules"],
      waysToTest: raw.waysToTest ?? [
        `Inspect official brief at ${canonicalUrl} and verify eligibility requirements.`,
      ],
    },
    recommendedAction: {
      immediateNextStep:
        raw.nextStepHint ??
        `Review official requirements at ${cleanOrg} (${canonicalUrl})${deadline ? ` before ${deadline}` : ""}.`,
      sevenDayValidationPlan: [
        "Verify all eligibility criteria and geographic constraints at the source URL.",
        "Benchmark required skills against your current portfolio or prototype.",
      ],
      thirtyDayExecutionPlan: [
        "Prepare tailored application / submission artifact aligned with program rubric.",
      ],
      suggestedMilestones: [
        deadline ? `Submit before deadline (${deadline})` : "Confirm timeline on official portal",
      ],
      clearSuccessCriteria: [
        "Verified eligibility and submitted complete application or prototype.",
      ],
    },
    scores,
    status: "discovered",
    isSampleData: false,
  };
}

export function normalizeSignal(
  raw: RawIngestedSignal,
  nowIso = new Date().toISOString()
): IntelligenceSignal | null {
  const cleanTitle = sanitizeExternalText(raw.title, 220);
  const cleanSummary = sanitizeExternalText(raw.summary, 1400);
  const cleanUrl = sanitizeExternalUrl(raw.sourceUrl);
  if (!cleanTitle || !cleanUrl) return null;

  const canonicalUrl = canonicalizeUrl(cleanUrl);
  const id = computeStableId("sig", `${raw.sourceId}:${canonicalUrl}`);
  const publishedAt = parseSafeIsoDate(raw.publishedAt) ?? nowIso.slice(0, 10);
  const cleanExcerpts = sanitizeStringArray(raw.evidenceExcerpts, 4, 360);
  const eq = Math.max(35, Math.min(96, Math.round(raw.evidenceQuality)));

  return {
    id,
    title: cleanTitle,
    summary: cleanSummary || cleanTitle,
    domain: raw.domain,
    geography: sanitizeExternalText(raw.geography, 100) || "Global",
    sourceId: raw.sourceId,
    sourceName: raw.sourceName,
    sourceUrl: canonicalUrl,
    publishedAt,
    retrievedAt: nowIso,
    lastVerifiedAt: nowIso,
    signalType: raw.signalType,
    whyItMatters: sanitizeExternalText(raw.whyItMatters, 500) || "Observed via live intelligence source.",
    potentialOpportunities: sanitizeStringArray(raw.potentialOpportunities, 5, 220),
    evidenceQuality: eq,
    confidence: eq >= 80 ? "High" : eq >= 60 ? "Medium" : "Low",
    verificationStatus: raw.verificationStatus,
    freshnessStatus: "live",
    evidenceExcerpts: cleanExcerpts,
    isSampleData: false,
    tags: sanitizeStringArray(raw.tags, 10, 50),
  };
}

/**
 * Deduplicates normalized opportunities within a single ingestion batch
 * by canonical URL, canonicalKey, and normalized title+organization key.
 */
export function deduplicateOpportunities(items: Opportunity[]): {
  unique: Opportunity[];
  duplicatesRemoved: number;
} {
  const seenKeys = new Set<string>();
  const seenUrls = new Set<string>();
  const seenTitleOrg = new Set<string>();
  const unique: Opportunity[] = [];
  let duplicatesRemoved = 0;

  for (const opp of items) {
    const urlKey = opp.originalSourceUrl ? canonicalizeUrl(opp.originalSourceUrl) : "";
    const titleOrgKey = `${normalizeTextKey(opp.title)}::${normalizeTextKey(opp.organization ?? "")}`;
    const cKey = opp.canonicalKey ?? opp.id;

    if (seenKeys.has(cKey) || (urlKey && seenUrls.has(urlKey)) || seenTitleOrg.has(titleOrgKey)) {
      duplicatesRemoved++;
      continue;
    }

    seenKeys.add(cKey);
    if (urlKey) seenUrls.add(urlKey);
    seenTitleOrg.add(titleOrgKey);
    unique.push(opp);
  }

  return { unique, duplicatesRemoved };
}
