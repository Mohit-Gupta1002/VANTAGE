import crypto from "node:crypto";
import type { DocumentChunk, IntelligenceSignal, Opportunity } from "../../types/index";

function hashText(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function approxTokens(text: string): number {
  return Math.max(1, Math.ceil(text.trim().split(/\s+/).length * 1.3));
}

function splitAtSentences(text: string, maxChars = 480, overlapChars = 80): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.split(/(?<=[.!?])\s+/);
  const parts: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (!sentence) continue;
    if ((current + " " + sentence).trim().length <= maxChars) {
      current = (current + " " + sentence).trim();
    } else {
      if (current) parts.push(current);
      if (sentence.length > maxChars) {
        for (let i = 0; i < sentence.length; i += maxChars - overlapChars) {
          parts.push(sentence.slice(i, i + maxChars).trim());
        }
        current = "";
      } else {
        const tail = current ? current.slice(Math.max(0, current.length - overlapChars)) : "";
        current = `${tail} ${sentence}`.trim();
      }
    }
  }

  if (current) parts.push(current);
  return parts;
}

export function chunkOpportunity(opp: Opportunity): DocumentChunk[] {
  const nowIso = opp.lastVerifiedAt ?? opp.retrievedAt ?? new Date().toISOString();
  const sourceUrl = opp.originalSourceUrl ?? opp.evidence.supportingSources[0]?.url ?? "";
  const sourceName = opp.sourceName ?? opp.organization ?? "VANTAGE";
  const org = opp.organization ?? sourceName;
  const header = `[${opp.title} | Org: ${org} | Category: ${opp.category} | Domains: ${opp.domains.join(", ")} | Geo: ${opp.geography} | Mode: ${opp.remoteAvailability ?? "unknown"}${opp.deadline ? ` | Deadline: ${opp.deadline}` : ""}]`;

  const metadata: DocumentChunk["metadata"] = {
    title: opp.title,
    organization: org,
    category: opp.category,
    domains: opp.domains,
    geography: opp.geography,
    remoteAvailability: opp.remoteAvailability ?? "unknown",
    deadline: opp.deadline ?? null,
    isExpired: Boolean(opp.isExpired),
    freshnessStatus: opp.freshnessStatus ?? (opp.isSampleData ? "demo" : "live"),
    sourceName,
    sourceUrl,
  };

  const chunks: DocumentChunk[] = [];

  // 1. Overview chunks
  const overviewParts = splitAtSentences(
    `${opp.summary} Tags: ${(opp.domainTags ?? []).join(", ")}.`,
    440
  );
  overviewParts.forEach((part, idx) => {
    const text = `${header} ${part}`.trim();
    chunks.push({
      chunkId: `${opp.id}::overview::${idx}`,
      docId: opp.id,
      docKind: "opportunity",
      section: "overview",
      text,
      contentHash: hashText(text),
      tokenCount: approxTokens(text),
      metadata,
      updatedAt: nowIso,
    });
  });

  // 2. Evidence excerpts chunk
  const excerpts = (opp.evidenceExcerpts ?? []).filter((e) => e.trim().length > 0);
  if (excerpts.length > 0) {
    const text = `${header} Evidence: ${excerpts.join(" | ")}`.trim();
    chunks.push({
      chunkId: `${opp.id}::evidence::0`,
      docId: opp.id,
      docKind: "opportunity",
      section: "evidence",
      text,
      contentHash: hashText(text),
      tokenCount: approxTokens(text),
      metadata,
      updatedAt: nowIso,
    });
  }

  // 3. Eligibility & required skills chunk
  const elig = (opp.eligibilityCriteria ?? []).filter((e) => e.trim().length > 0);
  const reqSkills = opp.valueCapture.requiredSkillsAndResources ?? [];
  if (elig.length > 0 || reqSkills.length > 0) {
    const text = `${header} Eligibility: ${elig.join("; ") || "Not specified"}. Skills: ${reqSkills.join(", ")}.`.trim();
    chunks.push({
      chunkId: `${opp.id}::eligibility::0`,
      docId: opp.id,
      docKind: "opportunity",
      section: "eligibility",
      text,
      contentHash: hashText(text),
      tokenCount: approxTokens(text),
      metadata,
      updatedAt: nowIso,
    });
  }

  return chunks;
}

export function chunkSignal(sig: IntelligenceSignal): DocumentChunk[] {
  const nowIso = sig.lastVerifiedAt ?? sig.retrievedAt ?? new Date().toISOString();
  const header = `[Signal: ${sig.title} | Domain: ${sig.domain} | Geo: ${sig.geography} | Source: ${sig.sourceName} | Published: ${sig.publishedAt}]`;
  const metadata: DocumentChunk["metadata"] = {
    title: sig.title,
    organization: sig.sourceName,
    category: sig.signalType,
    domains: [sig.domain],
    geography: sig.geography,
    remoteAvailability: "unknown",
    deadline: null,
    isExpired: false,
    freshnessStatus: sig.freshnessStatus ?? (sig.isSampleData ? "demo" : "live"),
    sourceName: sig.sourceName,
    sourceUrl: sig.sourceUrl,
  };

  const parts = splitAtSentences(`${sig.summary} ${sig.whyItMatters}`, 460);
  return parts.map((part, idx) => {
    const text = `${header} ${part}`.trim();
    return {
      chunkId: `${sig.id}::overview::${idx}`,
      docId: sig.id,
      docKind: "signal",
      section: idx === 0 ? "overview" : "evidence",
      text,
      contentHash: hashText(text),
      tokenCount: approxTokens(text),
      metadata,
      updatedAt: nowIso,
    };
  });
}
