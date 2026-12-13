const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "he",
  "in", "is", "it", "its", "of", "on", "or", "that", "the", "to", "was", "were",
  "will", "with", "this", "these", "those", "into", "over", "under", "across",
  "through", "about", "what", "when", "where", "which", "who", "how", "why",
  "can", "could", "should", "would", "may", "might", "between", "all", "any",
  "opportunities", "opportunity", "upcoming", "programs", "program",
]);

function stemToken(token: string): string {
  if (token.length >= 5 && token.endsWith("ies")) {
    return `${token.slice(0, -3)}y`;
  }
  if (
    token.length >= 5 &&
    token.endsWith("s") &&
    !token.endsWith("ss") &&
    !token.endsWith("us") &&
    !token.endsWith("is")
  ) {
    return token.slice(0, -1);
  }
  return token;
}

export function tokenizeText(text: string): string[] {
  if (!text) return [];
  const raw = text
    .toLowerCase()
    .replace(/[^a-z0-9+#.-]+/g, " ")
    .split(/\s+/);

  const tokens: string[] = [];
  for (const t of raw) {
    const clean = t.replace(/^[.-]+|[.-]+$/g, "");
    if (clean.length < 2) continue;
    if (STOPWORDS.has(clean)) continue;
    tokens.push(stemToken(clean));
  }
  return tokens;
}

export interface BM25Document<T> {
  id: string;
  item: T;
  titleText: string;
  tagsText: string;
  bodyText: string;
}

export interface BM25Hit<T> {
  id: string;
  item: T;
  score: number;
  matchedTerms: string[];
}

/**
 * Deterministic Okapi BM25 lexical ranker with field weighting (title 2.2x, tags 1.8x, body 1.0x)
 * and lightweight morphological plural stemming.
 */
export class BM25Ranker<T> {
  private readonly k1 = 1.5;
  private readonly b = 0.75;
  private readonly docs: Array<{
    id: string;
    item: T;
    tfTitle: Map<string, number>;
    tfTags: Map<string, number>;
    tfBody: Map<string, number>;
    length: number;
  }> = [];
  private readonly df = new Map<string, number>();
  private avgDocLength = 1;

  constructor(documents: Array<BM25Document<T>>) {
    let totalLength = 0;

    for (const doc of documents) {
      const titleTokens = tokenizeText(doc.titleText);
      const tagsTokens = tokenizeText(doc.tagsText);
      const bodyTokens = tokenizeText(doc.bodyText);

      const tfTitle = this.countFreq(titleTokens);
      const tfTags = this.countFreq(tagsTokens);
      const tfBody = this.countFreq(bodyTokens);
      const docLength = Math.max(1, titleTokens.length * 2 + tagsTokens.length + bodyTokens.length);
      totalLength += docLength;

      const uniqueTerms = new Set([...titleTokens, ...tagsTokens, ...bodyTokens]);
      for (const term of uniqueTerms) {
        this.df.set(term, (this.df.get(term) ?? 0) + 1);
      }

      this.docs.push({
        id: doc.id,
        item: doc.item,
        tfTitle,
        tfTags,
        tfBody,
        length: docLength,
      });
    }

    this.avgDocLength = this.docs.length > 0 ? totalLength / this.docs.length : 1;
  }

  private countFreq(tokens: string[]): Map<string, number> {
    const map = new Map<string, number>();
    for (const tok of tokens) {
      map.set(tok, (map.get(tok) ?? 0) + 1);
    }
    return map;
  }

  public search(query: string, limit = 10, minScore = 0.35): Array<BM25Hit<T>> {
    const queryTerms = Array.from(new Set(tokenizeText(query)));
    if (queryTerms.length === 0 || this.docs.length === 0) return [];

    const N = this.docs.length;
    const hits: Array<BM25Hit<T>> = [];

    for (const doc of this.docs) {
      let score = 0;
      const matchedTerms: string[] = [];

      for (const term of queryTerms) {
        const df = this.df.get(term) ?? 0;
        if (df === 0) continue;

        const weightedTf =
          (doc.tfTitle.get(term) ?? 0) * 2.2 +
          (doc.tfTags.get(term) ?? 0) * 1.8 +
          (doc.tfBody.get(term) ?? 0) * 1.0;

        if (weightedTf === 0) continue;
        matchedTerms.push(term);

        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const normLen = 1 - this.b + this.b * (doc.length / this.avgDocLength);
        const tfNorm = (weightedTf * (this.k1 + 1)) / (weightedTf + this.k1 * normLen);
        score += idf * tfNorm;
      }

      if (matchedTerms.length === 0) continue;

      // For multi-term queries (>=2 content terms), require at least 2 matched terms (or >=50% coverage)
      // so single incidental keyword overlaps (e.g. matching only "India" or "AI") do not surface unrelated items.
      const coverage = matchedTerms.length / queryTerms.length;
      if (queryTerms.length >= 2 && matchedTerms.length < Math.min(2, queryTerms.length)) {
        continue;
      }
      if (queryTerms.length >= 4 && coverage < 0.5) {
        continue;
      }

      score *= 0.6 + 0.6 * coverage;

      if (score >= minScore) {
        hits.push({
          id: doc.id,
          item: doc.item,
          score: Number(score.toFixed(4)),
          matchedTerms,
        });
      }
    }

    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, limit);
  }
}
