import type { ResearchClaim } from "../../types/index";
import { logEvent } from "../logging/logger";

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

/**
 * Deterministic post-generation citation verifier.
 * Drops ungrounded chunk IDs and ensures every returned claim points to actual retrieved chunks.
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
    const citedIds = Array.isArray(rc.citedChunkIds)
      ? rc.citedChunkIds.filter((id) => chunkMap.has(id))
      : [];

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

    verifiedClaims.push({
      text,
      citedChunkIds: citedIds,
      citations,
      verified: true,
    });
  }

  return verifiedClaims;
}

function buildExtractiveClaims(chunks: GroundedChunkInput[]): ResearchClaim[] {
  return chunks.slice(0, 4).map((ch) => ({
    text: `${ch.title} (${ch.sourceName}): ${ch.excerpt}`,
    citedChunkIds: [ch.chunkId],
    citations: [
      {
        chunkId: ch.chunkId,
        title: ch.title,
        url: ch.url,
        sourceName: ch.sourceName,
        excerpt: ch.excerpt,
      },
    ],
    verified: true,
  }));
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

  const model = process.env.VANTAGE_GEMINI_MODEL?.trim() || "gemini-2.5-flash";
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

    const verified = verifyClaimsAgainstChunks(parsed.claims ?? [], chunks);
    const inTokens = data.usageMetadata?.promptTokenCount ?? Math.ceil(prompt.length / 4);
    const outTokens = data.usageMetadata?.candidatesTokenCount ?? Math.ceil(rawText.length / 4);
    const estimatedUsd = Number(
      (((inTokens / 1_000_000) * 0.15) + ((outTokens / 1_000_000) * 0.60)).toFixed(8)
    );

    if (verified.length === 0) {
      return {
        claims: buildExtractiveClaims(chunks),
        synthesisMode: "extractive_fallback",
        fallbackDisclosure:
          "Gemini output lacked verifiable chunk citations; fell back to deterministic extractive claims.",
        llmInputTokens: inTokens,
        llmOutputTokens: outTokens,
        estimatedUsd,
      };
    }

    return {
      claims: verified,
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
  }
}
