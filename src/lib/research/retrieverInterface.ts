import type {
  DataFreshness,
  DomainType,
  IntelligenceSignal,
  Opportunity,
  OpportunityCategory,
  RemoteAvailability,
} from "../../types/index";

export interface RetrievalFilter {
  domain?: DomainType | "All";
  category?: OpportunityCategory | "All";
  geography?: string;
  remoteAvailability?: RemoteAvailability | "All";
  includeExpired?: boolean;
  includeDemo?: boolean;
  freshness?: DataFreshness | "all";
  limit?: number;
}

export interface RetrievedItem<T> {
  item: T;
  score: number;
  matchedTerms: string[];
  retrievalMethod:
    | "bm25_lexical"
    | "hybrid_rrf"
    | "semantic_vector"
    | "hybrid_reranked"
    | "graph_rag_multi_hop";
}

/**
 * Clean retrieval contract enabling future Phase 2 semantic/hybrid search and reranking
 * without breaking the Research Engine or API routes.
 */
export interface IntelligenceRetriever {
  readonly mode: "lexical_bm25" | "hybrid";
  retrieveOpportunities(
    query: string,
    filter?: RetrievalFilter
  ): Promise<Array<RetrievedItem<Opportunity>>>;
  retrieveSignals(
    query: string,
    filter?: RetrievalFilter
  ): Promise<Array<RetrievedItem<IntelligenceSignal>>>;
}
