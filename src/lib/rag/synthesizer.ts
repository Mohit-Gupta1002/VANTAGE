import type { ResearchClaim } from "../../types/index";
import { logEvent } from "../logging/logger";
import { tokenizeText } from "../research/bm25";
import {
  reconcileAiExecutionBudget,
  reserveAiExecutionBudget,
} from "../security/budget";

export interface GroundedChunkInput {
  chunkId: string;
  docId: string;
  title: string;
  sourceName: string;
  url: string;
  excerpt: string;
}

export interface SynthesisResult {
  claims: ResearchClaim[];
  synthesisMode: "gemini_rag" | "extractive_fallback" | "abstained";
  fallbackDisclosure?: string;
  llmInputTokens: number;
  llmOutputTokens: number;
  estimatedUsd: number;
}

function extractNumericFactTokens(text: string): string[] {
  const matches = text.toLowerCase().match(/\$?\b\d[\d,._]*\b/g) ?? [];
  return matches
    .map((m) => m.replace(/[$,_]/g, ""))
    .filter((m) => m.length >= 2);
}

const NEGATION_CUES = new Set([
  "not",
  "no",
  "never",
  "without",
  "none",
  "neither",
  "cannot",
  "lacks",
  "lack",
  "excludes",
  "exclude",
  "excluded",
  "prohibits",
  "prohibited",
  "forbids",
  "forbidden",
]);

const NEGATIVE_PREFIX_MAP: Record<string, string> = {
  ineligible: "eligible",
  unfunded: "funded",
  unpaid: "paid",
  unavailable: "available",
  unverified: "verified",
  unsupported: "supported",
  nondilutive: "dilutive",
  "non-dilutive": "dilutive",
  equityfree: "dilutive",
  "equity-free": "dilutive",
};

const MUTUALLY_EXCLUSIVE_POLARITIES: Array<[string[], string[]]> = [
  [["remote", "virtual", "online"], ["onsite", "inperson"]],
  [["free"], ["paid", "fee"]],
  [["open", "active"], ["closed", "expired", "cancelled", "canceled"]],
  [["eligible"], ["ineligible", "excluded"]],
  [["funded", "stipend", "grant"], ["unfunded", "unpaid"]],
  [["nondilutive", "equityfree"], ["dilutive", "equity"]],
];

const UNVERIFIED_ABSOLUTE_MODIFIERS = [
  "guaranteed",
  "guarantee",
  "guarantees",
  "100%",
  "mandatory",
  "always",
  "everyone",
];

function normalizePolarityText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\bcan't\b/g, "cannot")
    .replace(/\bwon't\b/g, "will not")
    .replace(/\bisn't\b/g, "is not")
    .replace(/\baren't\b/g, "are not")
    .replace(/\bdon't\b/g, "do not")
    .replace(/\bdoesn't\b/g, "does not")
    .replace(/\bdidn't\b/g, "did not")
    .replace(/\bno\s+longer\b/g, "not")
    .replace(/\bin-person\b/g, "inperson")
    .replace(/\bnon-dilutive\b/g, "nondilutive")
    .replace(/\bequity-free\b/g, "equityfree");
}

function extractNegatedConcepts(text: string): Set<string> {
  const clauses = normalizePolarityText(text)
    .split(/[.;!?\n—]+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const negated = new Set<string>();

  for (const clause of clauses) {
    const rawWords = clause.split(/[^a-z0-9]+/).filter(Boolean);
    for (let i = 0; i < rawWords.length; i += 1) {
      const w = rawWords[i];
      if (NEGATIVE_PREFIX_MAP[w]) {
        negated.add(NEGATIVE_PREFIX_MAP[w]);
        if (w === "unpaid") negated.add("stipend");
      }
      if (NEGATION_CUES.has(w)) {
        // Scope negation within the current clause (never cross sentence boundaries)
        const windowSlice = rawWords.slice(i + 1, i + 4).join(" ");
        for (const tok of tokenizeText(windowSlice)) {
          negated.add(tok);
        }
      }
    }
  }
  return negated;
}

function detectHeuristicContradiction(claimText: string, evidenceText: string): string | null {
  const claimNormalized = normalizePolarityText(claimText);
  const evidenceNormalized = normalizePolarityText(evidenceText);

  const claimTokens = new Set(tokenizeText(claimNormalized));
  const evidenceTokens = new Set(tokenizeText(evidenceNormalized));

  const claimNegated = extractNegatedConcepts(claimNormalized);
  const evidenceNegated = extractNegatedConcepts(evidenceNormalized);

  // Case 1: Evidence explicitly negates concept C while claim positively asserts C without negating it
  for (const c of evidenceNegated) {
    if (claimTokens.has(c) && !claimNegated.has(c)) {
      return `Potential negation conflict: cited evidence negates '${c}' whereas claim asserts it positively.`;
    }
  }

  // Case 2: Claim negates concept C while evidence positively mentions C without negating it
  for (const c of claimNegated) {
    if (evidenceTokens.has(c) && !evidenceNegated.has(c)) {
      return `Potential negation conflict: claim negates '${c}' whereas cited evidence does not.`;
    }
  }

  // Case 3: Mutually exclusive polarity pairs (e.g., remote vs onsite, open vs closed, funded vs unfunded)
  const claimRaw = new Set(claimNormalized.split(/[^a-z0-9]+/).filter(Boolean));
  const evRaw = new Set(evidenceNormalized.split(/[^a-z0-9]+/).filter(Boolean));

  for (const [sideA, sideB] of MUTUALLY_EXCLUSIVE_POLARITIES) {
    const claimHasA = sideA.some((w) => claimRaw.has(w) && !claimNegated.has(w));
    const claimHasB = sideB.some((w) => claimRaw.has(w) && !claimNegated.has(w));
    const evHasA = sideA.some((w) => evRaw.has(w) && !evidenceNegated.has(w));
    const evHasB = sideB.some((w) => evRaw.has(w) && !evidenceNegated.has(w));

    if (claimHasA && !claimHasB && evHasB && !evHasA) {
      return `Potential polarity conflict: claim states '${sideA[0]}' while cited evidence indicates '${sideB[0]}'.`;
    }
    if (claimHasB && !claimHasA && evHasA && !evHasB) {
      return `Potential polarity conflict: claim states '${sideB[0]}' while cited evidence indicates '${sideA[0]}'.`;
    }
  }

  // Case 4: Strong unverified guarantee / universal quantifier absent from evidence
  for (const mod of UNVERIFIED_ABSOLUTE_MODIFIERS) {
    if (claimNormalized.includes(mod) && !evidenceNormalized.includes(mod)) {
      return `Claim introduces strong guarantee/quantifier ('${mod}') absent from cited evidence.`;
    }
  }

  return null;
}

/**
 * Deterministic post-generation citation & lexical-polarity heuristic verifier.
 * Explicitly separates citation reference validity (does the cited chunk ID exist?)
 * from heuristic claim-evidence support (lexical overlap, numeric match, and negation/polarity consistency).
 * Note: This is a deterministic lexical & polarity heuristic, NOT formal semantic NLI entailment.
 */
export function verifyClaimsAgainstChunks(
  rawClaims: Array<{ text?: string; citedChunkIds?: string[] }>,
  chunks: GroundedChunkInput[]
): ResearchClaim[] {
  const chunkMap = new Map(chunks.map((c) => [c.chunkId, c]));
  const verifiedClaims: ResearchClaim[] = [];

  for (const rc of rawClaims) {
    const text = (rc.text ?? "").trim();
    if (!text) continue;
    const requestedIds = Array.isArray(rc.citedChunkIds) ? rc.citedChunkIds : [];
    const citedIds = requestedIds.filter((id) => chunkMap.has(id));

    if (citedIds.length === 0) continue;

    const citations = citedIds.map((id) => {
      const ch = chunkMap.get(id)!;
      return {
        chunkId: ch.chunkId,
        title: ch.title,
        url: ch.url,
        sourceName: ch.sourceName,
        excerpt: ch.excerpt,
      };
    });

    const combinedEvidence = citations
      .map((c) => `${c.title} ${c.sourceName} ${c.excerpt}`)
      .join(" ");
    const evidenceTokens = new Set(tokenizeText(combinedEvidence));
    const claimTokens = Array.from(new Set(tokenizeText(text)));

    const matchedCount = claimTokens.filter((t) => evidenceTokens.has(t)).length;
    const tokenSupportRatio =
      claimTokens.length > 0 ? matchedCount / claimTokens.length : 0;

    // Verify any concrete numbers, years, or award amounts mentioned in the claim
    const claimNums = extractNumericFactTokens(text);
    const evidenceNumSet = new Set(extractNumericFactTokens(combinedEvidence));
    const ungroundedNums = claimNums.filter((n) => !evidenceNumSet.has(n));

    const contradictionReason = detectHeuristicContradiction(text, combinedEvidence);
    const contradictionDetected = contradictionReason !== null;

    const evidenceSupportScore = Number(
      Math.max(
        0,
        Math.min(
          1,
          (contradictionDetected ? Math.min(tokenSupportRatio, 0.15) : tokenSupportRatio) -
            (ungroundedNums.length > 0 ? 0.45 : 0)
        )
      ).toFixed(3)
    );

    const citationReferenceValid =
      citedIds.length > 0 && citedIds.length === requestedIds.length;
    const supportedByEvidence =
      !contradictionDetected &&
      matchedCount >= 2 &&
      tokenSupportRatio >= 0.6 &&
      ungroundedNums.length === 0;
    const verified = citationReferenceValid && supportedByEvidence;

    let verificationNote: string | undefined;
    if (!citationReferenceValid) {
      verificationNote = "Partial citation reference mismatch (ungrounded chunk ID stripped).";
    } else if (contradictionReason) {
      verificationNote = `${contradictionReason} (lexical heuristic check)`;
    } else if (ungroundedNums.length > 0) {
      verificationNote = `Claim cites unverified numeric value(s) absent from excerpt: ${ungroundedNums.join(", ")}.`;
    } else if (!supportedByEvidence) {
      verificationNote = `Insufficient lexical support heuristic (${Math.round(tokenSupportRatio * 100)}% token overlap < 60% threshold); not proven entailed.`;
    }

    verifiedClaims.push({
      text,
      citedChunkIds: citedIds,
      citationReferenceValid,
      evidenceSupportScore,
      supportedByEvidence,
      contradictionDetected,
      verificationMethod: "lexical_polarity_heuristic",
      verificationNote,
      citations,
      verified,
    });
  }

  return verifiedClaims;
}

function buildExtractiveClaims(chunks: GroundedChunkInput[]): ResearchClaim[] {
  const raw = chunks.slice(0, 4).map((ch) => ({
    text: `${ch.title} (${ch.sourceName}): ${ch.excerpt}`,
    citedChunkIds: [ch.chunkId],
  }));
  return verifyClaimsAgainstChunks(raw, chunks);
}

/**
 * Evidence-grounded synthesis with Gemini (when GEMINI_API_KEY is configured)
 * and deterministic claim-level extractive fallback when offline or unconfigured.
 */
export async function synthesizeGroundedClaims(
  query: string,
  chunks: GroundedChunkInput[],
  options?: { enableGemini?: boolean }
): Promise<SynthesisResult> {
  if (chunks.length === 0) {
    return {
      claims: [],
      synthesisMode: "abstained",
      llmInputTokens: 0,
      llmOutputTokens: 0,
      estimatedUsd: 0,
    };
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const shouldUseGemini =
    (options?.enableGemini ?? true) && Boolean(geminiKey && !geminiKey.includes("your_"));

  if (!shouldUseGemini || !geminiKey) {
    return {
      claims: buildExtractiveClaims(chunks),
      synthesisMode: "extractive_fallback",
      fallbackDisclosure:
        "Extractive synthesis used (GEMINI_API_KEY not configured; claims quoted directly from retrieved chunks).",
      llmInputTokens: 0,
      llmOutputTokens: 0,
      estimatedUsd: 0,
    };
  }

  const model = process.env.VANTAGE_GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const numberedContext = chunks
    .slice(0, 6)
    .map(
      (c) =>
        `CHUNK_ID=${c.chunkId}\nTITLE=${c.title}\nSOURCE=${c.sourceName}\nURL=${c.url}\nEXCERPT=${c.excerpt}`
    )
    .join("\n---\n");

  const prompt = [
    "You are VANTAGE's evidence-grounded intelligence synthesizer.",
    "Rules:",
    "1. Answer ONLY using facts explicitly stated in the provided CHUNK_ID blocks.",
    "2. Never invent deadlines, organizations, URLs, or eligibility requirements.",
    "3. Output strict JSON: {\"claims\": [{\"text\": \"...\", \"citedChunkIds\": [\"...\"]}]} with 2 to 4 concise claims.",
    "4. Every claim MUST cite at least one exact CHUNK_ID from the context.",
    `Query: ${query}`,
    `Context:\n${numberedContext}`,
  ].join("\n\n");

  const reservation = await reserveAiExecutionBudget(0.015);
  if (!reservation.allowed) {
    return {
      claims: buildExtractiveClaims(chunks),
      synthesisMode: "extractive_fallback",
      fallbackDisclosure:
        reservation.reason ??
        "Cloud AI synthesis budget exhausted; fell back to deterministic extractive claims.",
      llmInputTokens: 0,
      llmOutputTokens: 0,
      estimatedUsd: 0,
    };
  }

  let reconciledUsd = 0;
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": geminiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      throw new Error(`Gemini generateContent failed with HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };

    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
    const parsed = JSON.parse(rawText) as {
      claims?: Array<{ text?: string; citedChunkIds?: string[] }>;
    };

    const evaluated = verifyClaimsAgainstChunks(parsed.claims ?? [], chunks);
    const supported = evaluated.filter((c) => c.verified);
    const inTokens = data.usageMetadata?.promptTokenCount ?? Math.ceil(prompt.length / 4);
    const outTokens = data.usageMetadata?.candidatesTokenCount ?? Math.ceil(rawText.length / 4);
    const estimatedUsd = Number(
      (((inTokens / 1_000_000) * 0.15) + ((outTokens / 1_000_000) * 0.60)).toFixed(8)
    );
    reconciledUsd = estimatedUsd;

    if (supported.length === 0) {
      return {
        claims: buildExtractiveClaims(chunks),
        synthesisMode: "extractive_fallback",
        fallbackDisclosure:
          "Gemini output failed claim-evidence support verification; fell back to deterministic extractive claims.",
        llmInputTokens: inTokens,
        llmOutputTokens: outTokens,
        estimatedUsd,
      };
    }

    return {
      claims: supported,
      synthesisMode: "gemini_rag",
      llmInputTokens: inTokens,
      llmOutputTokens: outTokens,
      estimatedUsd,
    };
  } catch (err) {
    logEvent("warn", "gemini_synthesis_failed_using_extractive_fallback", {
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      claims: buildExtractiveClaims(chunks),
      synthesisMode: "extractive_fallback",
      fallbackDisclosure:
        "Gemini synthesis unavailable; fell back to deterministic extractive claims from retrieved chunks.",
      llmInputTokens: 0,
      llmOutputTokens: 0,
      estimatedUsd: 0,
    };
  } finally {
    await reconcileAiExecutionBudget(reservation.reservationId, reconciledUsd);
  }
}
