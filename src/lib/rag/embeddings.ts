import crypto from "node:crypto";
import { tokenizeText } from "../research/bm25";
import type { IntelligenceStore } from "../storage";
import { logEvent } from "../logging/logger";
import {
  checkAiExecutionBudget,
  reconcileAiExecutionBudget,
  reserveAiExecutionBudget,
} from "../security/budget";
import { getConfigurableNeuralDimension, resolveEmbeddingSpace } from "../storage/pgvector";

export interface RagEmbeddingProvider {
  readonly providerKind: "gemini" | "local_semantic_hash";
  readonly modelId: string;
  readonly dimensions: number;
  embedBatch(texts: string[]): Promise<number[][]>;
}

const CONCEPT_GROUPS: Array<{ anchor: string; terms: string[] }> = [
  { anchor: "concept_ai", terms: ["ai", "artificial", "intelligence", "ml", "machine", "learning", "llm", "agent", "agentic", "rag", "neural", "nlp", "transformer", "genai"] },
  { anchor: "concept_intern", terms: ["intern", "internship", "apprentice", "apprenticeship", "fellow", "fellowship", "trainee", "student", "undergrad", "undergraduate", "reu", "visiting", "exchange"] },
  { anchor: "concept_grant", terms: ["grant", "funding", "non-dilutive", "fellowship", "prize", "award", "scholarship", "bounty", "solicitation", "sbir", "nsf", "seed"] },
  { anchor: "concept_hackathon", terms: ["hackathon", "competition", "challenge", "contest", "conference", "developer", "event", "cfp", "summit", "sprint"] },
  { anchor: "concept_india", terms: ["india", "indian", "bengaluru", "bangalore", "hyderabad", "delhi", "mumbai", "chennai", "pune", "apac"] },
  { anchor: "concept_remote", terms: ["remote", "online", "worldwide", "global", "distributed", "anywhere", "virtual"] },
  { anchor: "concept_startup", terms: ["startup", "founder", "venture", "vc", "incubator", "accelerator", "entrepreneur", "saas", "b2b"] },
  { anchor: "concept_research", terms: ["research", "paper", "arxiv", "preprint", "lab", "academic", "doctoral", "phd", "postdoc", "scientific", "bioinformatics", "genomics"] },
  { anchor: "concept_climate", terms: ["climate", "energy", "solar", "grid", "microgrid", "battery", "clean", "carbon", "nuclear"] },
  { anchor: "concept_legal", terms: ["legal", "legaltech", "compliance", "audit", "policy", "regulatory", "eu", "gdpr", "contract"] },
];

const TERM_TO_CONCEPT = new Map<string, string[]>();
for (const group of CONCEPT_GROUPS) {
  for (const term of group.terms) {
    const existing = TERM_TO_CONCEPT.get(term) ?? [];
    existing.push(group.anchor);
    TERM_TO_CONCEPT.set(term, existing);
  }
}

function hashFeatureIndex(feature: string, dimensions: number): { index: number; sign: number } {
  const digest = crypto.createHash("sha256").update(feature).digest();
  const index = digest.readUInt32BE(0) % dimensions;
  const sign = (digest[4] & 1) === 0 ? 1 : -1;
  return { index, sign };
}

function normalizeL2(vec: number[]): number[] {
  let normSq = 0;
  for (const v of vec) normSq += v * v;
  const norm = Math.sqrt(normSq);
  if (norm === 0) return vec;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

/**
 * Deterministic, zero-cost local semantic feature-hashing embedder (256 dimensions).
 * Projects unigrams, domain concept anchors, and character trigrams into an L2-normalized vector.
 */
export class LocalSemanticHashEmbeddingProvider implements RagEmbeddingProvider {
  public readonly providerKind = "local_semantic_hash" as const;
  public readonly modelId = "vantage-local-semantic-hash-v1";
  public readonly dimensions = 256;

  public async embedBatch(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embedOne(text));
  }

  private embedOne(text: string): number[] {
    const vec = new Array<number>(this.dimensions).fill(0);
    const tokens = tokenizeText(text);

    for (const tok of tokens) {
      // Token feature
      const tokHash = hashFeatureIndex(`tok:${tok}`, this.dimensions);
      vec[tokHash.index] += tokHash.sign * 1.4;

      // Semantic concept expansion
      const concepts = TERM_TO_CONCEPT.get(tok);
      if (concepts) {
        for (const concept of concepts) {
          const cHash = hashFeatureIndex(`concept:${concept}`, this.dimensions);
          vec[cHash.index] += cHash.sign * 1.1;
        }
      }

      // Character trigrams for morphological tolerance
      if (tok.length >= 4) {
        for (let i = 0; i <= tok.length - 3; i++) {
          const tri = tok.slice(i, i + 3);
          const triHash = hashFeatureIndex(`tri:${tri}`, this.dimensions);
          vec[triHash.index] += triHash.sign * 0.35;
        }
      }
    }

    return normalizeL2(vec);
  }
}

/**
 * Optional Gemini Embeddings provider using GEMINI_API_KEY strictly on the server.
 * Falls back transparently to LocalSemanticHashEmbeddingProvider if unconfigured or unavailable.
 */
export class GeminiEmbeddingProvider implements RagEmbeddingProvider {
  public readonly providerKind = "gemini" as const;
  public readonly modelId: string;
  public readonly dimensions: number;
  private readonly apiKey: string;

  constructor(
    apiKey: string,
    modelId = process.env.VANTAGE_GEMINI_EMBED_MODEL?.trim() || "gemini-embedding-001",
    dimensions = getConfigurableNeuralDimension()
  ) {
    this.apiKey = apiKey;
    this.modelId = modelId;
    this.dimensions = dimensions;
  }

  public async embedBatch(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.modelId)}:batchEmbedContents`;
    const BATCH_SIZE = 90; // Gemini :batchEmbedContents caps batches at 100 requests
    const out: number[][] = [];

    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      if (i > 0) {
        await new Promise((r) => setTimeout(r, 200));
      }
      const slice = texts.slice(i, i + BATCH_SIZE);
      const requests = slice.map((text) => ({
        model: `models/${this.modelId}`,
        content: { parts: [{ text: text.slice(0, 2000) }] },
        outputDimensionality: this.dimensions,
      }));

      const doFetch = () =>
        fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey,
          },
          body: JSON.stringify({ requests }),
          signal: AbortSignal.timeout(15_000),
        });

      let res = await doFetch();
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 1_500));
        res = await doFetch();
      }

      if (!res.ok) {
        throw new Error(`Gemini embedding request failed with HTTP ${res.status}`);
      }

      const data = (await res.json()) as {
        embeddings?: Array<{ values?: number[] }>;
      };
      const vectors = (data.embeddings ?? []).map((e) => e.values ?? []);
      if (vectors.length !== slice.length || vectors.some((v) => v.length === 0)) {
        throw new Error("Malformed Gemini embedding batch response");
      }
      for (const vec of vectors) {
        out.push(normalizeL2(vec));
      }
    }
    return out;
  }
}

export interface CachedEmbeddingResult {
  vectors: number[][];
  providerKind: "gemini" | "local_semantic_hash";
  modelId: string;
  cacheHits: number;
  cacheMisses: number;
  tokensProcessed: number;
  estimatedUsd: number;
  fallbackDisclosure?: string;
}

export class CachedEmbeddingService {
  private readonly localFallback = new LocalSemanticHashEmbeddingProvider();
  private readonly primaryProvider: RagEmbeddingProvider;
  private readonly store: IntelligenceStore;

  constructor(
    store: IntelligenceStore,
    provider?: RagEmbeddingProvider,
    options?: { allowCloud?: boolean }
  ) {
    this.store = store;
    if (provider) {
      this.primaryProvider = provider;
    } else {
      const geminiKey = process.env.GEMINI_API_KEY?.trim();
      const cloudPermitted = (options?.allowCloud ?? true) && checkAiExecutionBudget(0.005).allowed;
      this.primaryProvider =
        cloudPermitted && geminiKey && !geminiKey.includes("your_")
          ? new GeminiEmbeddingProvider(geminiKey)
          : this.localFallback;
    }
  }

  public getActiveSpace() {
    const resolved = resolveEmbeddingSpace(
      this.primaryProvider.modelId,
      this.primaryProvider.dimensions
    );
    return {
      modelId: this.primaryProvider.modelId,
      dimension: this.primaryProvider.dimensions,
      spaceId: resolved.spaceId,
      providerKind: this.primaryProvider.providerKind,
    };
  }

  public async embedWithCache(texts: string[]): Promise<CachedEmbeddingResult> {
    if (texts.length === 0) {
      return {
        vectors: [],
        providerKind: this.primaryProvider.providerKind,
        modelId: this.primaryProvider.modelId,
        cacheHits: 0,
        cacheMisses: 0,
        tokensProcessed: 0,
        estimatedUsd: 0,
      };
    }

    let activeProvider = this.primaryProvider;
    let fallbackDisclosure: string | undefined;

    if (activeProvider.providerKind === "local_semantic_hash") {
      fallbackDisclosure =
        "Using deterministic local semantic-hash embeddings (GEMINI_API_KEY not configured for cloud embeddings).";
    }

    const hashes = texts.map((t) =>
      crypto.createHash("sha256").update(t).digest("hex").slice(0, 16)
    );

    const tryProvider = async (provider: RagEmbeddingProvider) => {
      const vectors: Array<number[] | null> = new Array(texts.length).fill(null);
      const missingIndices: number[] = [];
      const missingTexts: string[] = [];
      let cacheHits = 0;

      for (let i = 0; i < texts.length; i++) {
        const cached = await this.store.getCachedEmbedding(provider.modelId, hashes[i]);
        if (cached && cached.length > 0) {
          vectors[i] = cached;
          cacheHits++;
        } else {
          missingIndices.push(i);
          missingTexts.push(texts[i]);
        }
      }

      let tokensProcessed = 0;
      let reservationId: string | undefined;
      let actualUsd = 0;
      if (missingTexts.length > 0) {
        if (provider.providerKind === "gemini") {
          const reservation = await reserveAiExecutionBudget(0.005);
          if (!reservation.allowed) {
            throw new Error(reservation.reason ?? "Cloud AI embedding budget exceeded.");
          }
          reservationId = reservation.reservationId;
        }
        try {
          const CHUNK_SLICE = 90;
          for (let offset = 0; offset < missingTexts.length; offset += CHUNK_SLICE) {
            const sliceTexts = missingTexts.slice(offset, offset + CHUNK_SLICE);
            const sliceIndices = missingIndices.slice(offset, offset + CHUNK_SLICE);
            const computed = await provider.embedBatch(sliceTexts);
            for (let m = 0; m < sliceIndices.length; m++) {
              const origIdx = sliceIndices[m];
              vectors[origIdx] = computed[m];
              tokensProcessed += Math.max(1, Math.ceil(sliceTexts[m].split(/\s+/).length * 1.3));
              await this.store.setCachedEmbedding(provider.modelId, hashes[origIdx], computed[m]);
            }
          }
          actualUsd =
            provider.providerKind === "gemini"
              ? Number(((tokensProcessed / 1_000_000) * 0.025).toFixed(8))
              : 0;
        } finally {
          if (reservationId) {
            await reconcileAiExecutionBudget(reservationId, actualUsd);
          }
        }
      }

      const estimatedUsd = actualUsd;

      return {
        vectors: vectors as number[][],
        providerKind: provider.providerKind,
        modelId: provider.modelId,
        cacheHits,
        cacheMisses: missingTexts.length,
        tokensProcessed,
        estimatedUsd,
      };
    };

    try {
      const result = await tryProvider(activeProvider);
      return { ...result, fallbackDisclosure };
    } catch (err) {
      logEvent("warn", "primary_embedding_failed_falling_back_to_local", {
        provider: activeProvider.providerKind,
        error: err instanceof Error ? err.message : String(err),
      });
      activeProvider = this.localFallback;
      const fallbackResult = await tryProvider(activeProvider);
      return {
        ...fallbackResult,
        fallbackDisclosure:
          "Cloud embedding service unavailable; fell back to deterministic local semantic-hash embeddings.",
      };
    }
  }
}
