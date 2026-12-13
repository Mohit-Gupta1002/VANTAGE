import { z } from "zod";
import type {
  DomainType,
  Opportunity,
  OpportunityCategory,
  RemoteAvailability,
  RetrievalMode,
} from "../../types/index";
import { RAW_HISTORICAL_EVENTS, RAW_SIGNALS, SEED_OPPORTUNITIES } from "../data/seed";
import { DEFAULT_USER_PROFILE } from "../data/profile";
import { getAllSourceHealth } from "../ingestion/pipeline";
import { logEvent } from "../logging/logger";
import { executeResearchQuery, LexicalBM25Retriever } from "../research";
import { BM25Ranker } from "../research/bm25";
import { calculatePersonalFit } from "../scoring";
import { detectPromptInjection, sanitizeExternalText } from "../security/sanitize";
import { getIntelligenceStore, type IntelligenceStore } from "../storage";

export const READONLY_MCP_TOOL_NAMES = [
  "search_opportunities",
  "get_opportunity_details",
  "search_intelligence_signals",
  "retrieve_evidence",
  "get_source_health",
  "evaluate_opportunity_fit",
  "retrieve_historical_context",
] as const;

export const STATE_CHANGING_MCP_TOOL_NAMES = ["propose_save_opportunity"] as const;

export type McpToolName =
  | (typeof READONLY_MCP_TOOL_NAMES)[number]
  | (typeof STATE_CHANGING_MCP_TOOL_NAMES)[number];

export interface McpExecutionContext {
  authorized: boolean;
  humanApproved?: boolean;
  actor?: string;
  store?: IntelligenceStore;
  opportunitiesOverride?: Opportunity[];
}

export interface McpToolResult<T = unknown> {
  ok: boolean;
  toolName: string;
  readOnly: boolean;
  status: "ok" | "blocked_unauthorized" | "blocked_approval" | "blocked_injection" | "not_found" | "validation_error";
  durationMs: number;
  data?: T;
  error?: string;
}

export const SearchOpportunitiesSchema = z.object({
  query: z.string().min(2).max(250),
  domain: z.string().max(80).optional(),
  category: z.string().max(80).optional(),
  geography: z.string().max(80).optional(),
  remoteAvailability: z.enum(["remote", "hybrid", "onsite", "unknown", "All"]).optional(),
  includeExpired: z.boolean().optional(),
  limit: z.number().int().min(1).max(15).optional(),
});

export const GetOpportunityDetailsSchema = z.object({
  opportunityId: z.string().min(2).max(120),
});

export const SearchSignalsSchema = z.object({
  query: z.string().min(2).max(250),
  domain: z.string().max(80).optional(),
  geography: z.string().max(80).optional(),
  minEvidenceQuality: z.number().min(0).max(100).optional(),
  limit: z.number().int().min(1).max(15).optional(),
});

export const RetrieveEvidenceSchema = z.object({
  query: z.string().min(2).max(250),
  domain: z.string().max(80).optional(),
  geography: z.string().max(80).optional(),
  retrievalMode: z.enum(["bm25", "semantic", "hybrid_rrf", "hybrid_reranked", "graph_rag"]).optional(),
  limit: z.number().int().min(1).max(12).optional(),
});

export const GetSourceHealthSchema = z.object({
  onlyEnabled: z.boolean().optional(),
});

export const EvaluateOpportunityFitSchema = z.object({
  opportunityId: z.string().min(2).max(120),
});

export const RetrieveHistoricalContextSchema = z.object({
  query: z.string().min(2).max(250),
  domain: z.string().max(80).optional(),
  limit: z.number().int().min(1).max(6).optional(),
});

export const ProposeSaveOpportunitySchema = z.object({
  opportunityId: z.string().min(2).max(120),
  notes: z.string().max(1000).optional(),
  nextAction: z.string().max(300).optional(),
  humanApproved: z.boolean().optional(),
});

function hasInjectionRisk(args: Record<string, unknown>): string | null {
  for (const val of Object.values(args)) {
    if (typeof val === "string") {
      const scan = detectPromptInjection(val);
      if (scan.flagged) {
        return `Prompt injection / unsafe directive rejected (${scan.matchedPatterns.join(", ")})`;
      }
    }
  }
  return null;
}

/**
 * Executes a scoped, allowlisted MCP tool directly against VANTAGE's deterministic services.
 * Rejects arbitrary SQL/shell/filesystem/network requests, enforces authorization on private profile
 * evaluation, and enforces human approval on state-changing actions.
 */
export async function executeVantageMcpTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: McpExecutionContext
): Promise<McpToolResult> {
  const t0 = performance.now();
  const store = ctx.store ?? getIntelligenceStore();
  const isReadOnly = (READONLY_MCP_TOOL_NAMES as readonly string[]).includes(toolName);
  const isMutating = (STATE_CHANGING_MCP_TOOL_NAMES as readonly string[]).includes(toolName);

  if (!isReadOnly && !isMutating) {
    return {
      ok: false,
      toolName,
      readOnly: false,
      status: "blocked_unauthorized",
      durationMs: Number((performance.now() - t0).toFixed(2)),
      error: `Tool '${sanitizeExternalText(toolName, 64)}' is not in VANTAGE's allowlisted MCP registry.`,
    };
  }

  const injErr = hasInjectionRisk(rawArgs ?? {});
  if (injErr) {
    logEvent("warn", "mcp_tool_prompt_injection_blocked", {
      toolName,
      actor: ctx.actor ?? "unknown",
    });
    return {
      ok: false,
      toolName,
      readOnly: isReadOnly,
      status: "blocked_injection",
      durationMs: Number((performance.now() - t0).toFixed(2)),
      error: injErr,
    };
  }

  try {
    if (toolName === "search_opportunities") {
      const parsed = SearchOpportunitiesSchema.parse(rawArgs);
      const persistedOpps =
        ctx.opportunitiesOverride ??
        (await store.getOpportunities({ includeExpired: Boolean(parsed.includeExpired) }));
      const corpus = persistedOpps.length > 0 ? persistedOpps : SEED_OPPORTUNITIES;
      const retriever = new LexicalBM25Retriever(corpus, []);
      const hits = await retriever.retrieveOpportunities(sanitizeExternalText(parsed.query, 250), {
        domain: parsed.domain as DomainType | "All" | undefined,
        category: parsed.category as OpportunityCategory | "All" | undefined,
        geography: parsed.geography,
        remoteAvailability: parsed.remoteAvailability as RemoteAvailability | "All" | undefined,
        includeExpired: Boolean(parsed.includeExpired),
        limit: parsed.limit ?? 6,
      });

      const results = hits.map((h) => ({
        id: h.item.id,
        title: h.item.title,
        organization: h.item.organization ?? "Unspecified",
        category: h.item.category,
        domains: h.item.domains,
        geography: h.item.geography,
        remoteAvailability: h.item.remoteAvailability ?? "unknown",
        deadline: h.item.deadline ?? null,
        isExpired: Boolean(h.item.isExpired),
        freshnessStatus: h.item.freshnessStatus ?? (h.item.isSampleData ? "demo" : "live"),
        originalSourceUrl: h.item.originalSourceUrl ?? "",
        sourceName: h.item.sourceName ?? "VANTAGE",
        eligibilityCriteria: h.item.eligibilityCriteria ?? [],
        evidenceExcerpts: h.item.evidenceExcerpts ?? [h.item.summary.slice(0, 220)],
        opportunityScore: h.item.scores.totalOpportunityScore,
        bm25Score: h.score,
        matchedTerms: h.matchedTerms,
      }));

      logEvent("info", "mcp_tool_executed", { toolName, resultCount: results.length });
      return {
        ok: true,
        toolName,
        readOnly: true,
        status: "ok",
        durationMs: Number((performance.now() - t0).toFixed(2)),
        data: { count: results.length, isDemoCorpus: persistedOpps.length === 0, results },
      };
    }

    if (toolName === "get_opportunity_details") {
      const parsed = GetOpportunityDetailsSchema.parse(rawArgs);
      const id = sanitizeExternalText(parsed.opportunityId, 120);
      const persistedOpps = ctx.opportunitiesOverride ?? (await store.getOpportunities({ includeExpired: true }));
      const opp =
        persistedOpps.find((o) => o.id === id) ?? SEED_OPPORTUNITIES.find((o) => o.id === id);

      if (!opp) {
        return {
          ok: false,
          toolName,
          readOnly: true,
          status: "not_found",
          durationMs: Number((performance.now() - t0).toFixed(2)),
          error: `Opportunity '${id}' was not found.`,
        };
      }

      logEvent("info", "mcp_tool_executed", { toolName, opportunityId: id });
      return {
        ok: true,
        toolName,
        readOnly: true,
        status: "ok",
        durationMs: Number((performance.now() - t0).toFixed(2)),
        data: {
          id: opp.id,
          title: opp.title,
          summary: opp.summary,
          organization: opp.organization ?? "Unspecified",
          category: opp.category,
          domains: opp.domains,
          geography: opp.geography,
          remoteAvailability: opp.remoteAvailability ?? "unknown",
          deadline: opp.deadline ?? null,
          isExpired: Boolean(opp.isExpired),
          freshnessStatus: opp.freshnessStatus ?? (opp.isSampleData ? "demo" : "live"),
          originalSourceUrl: opp.originalSourceUrl ?? "",
          sourceName: opp.sourceName ?? "VANTAGE",
          eligibilityCriteria: opp.eligibilityCriteria ?? [],
          evidenceExcerpts: opp.evidenceExcerpts ?? [],
          scores: opp.scores,
        },
      };
    }

    if (toolName === "search_intelligence_signals") {
      const parsed = SearchSignalsSchema.parse(rawArgs);
      const persistedSignals = await store.getSignals();
      const corpus = persistedSignals.length > 0 ? persistedSignals : RAW_SIGNALS;
      const retriever = new LexicalBM25Retriever([], corpus);
      const hits = await retriever.retrieveSignals(sanitizeExternalText(parsed.query, 250), {
        domain: parsed.domain as DomainType | "All" | undefined,
        geography: parsed.geography,
        limit: parsed.limit ?? 6,
      });

      const minQual = parsed.minEvidenceQuality ?? 0;
      const filtered = hits
        .filter((h) => h.item.evidenceQuality >= minQual)
        .map((h) => ({
          id: h.item.id,
          title: h.item.title,
          summary: h.item.summary,
          domain: h.item.domain,
          geography: h.item.geography,
          sourceName: h.item.sourceName,
          sourceUrl: h.item.sourceUrl,
          publishedAt: h.item.publishedAt,
          freshnessStatus: h.item.freshnessStatus ?? (h.item.isSampleData ? "demo" : "live"),
          evidenceQuality: h.item.evidenceQuality,
          whyItMatters: h.item.whyItMatters,
        }));

      logEvent("info", "mcp_tool_executed", { toolName, resultCount: filtered.length });
      return {
        ok: true,
        toolName,
        readOnly: true,
        status: "ok",
        durationMs: Number((performance.now() - t0).toFixed(2)),
        data: { count: filtered.length, isDemoCorpus: persistedSignals.length === 0, signals: filtered },
      };
    }

    if (toolName === "retrieve_evidence") {
      const parsed = RetrieveEvidenceSchema.parse(rawArgs);
      const report = await executeResearchQuery({
        query: sanitizeExternalText(parsed.query, 250),
        domain: parsed.domain as DomainType | "All" | undefined,
        geography: parsed.geography,
        retrievalMode: (parsed.retrievalMode as RetrievalMode | undefined) ?? "hybrid_rrf",
        limit: parsed.limit ?? 6,
        includeDemoFallback: false,
        enableGemini: false,
        store,
        opportunitiesOverride: ctx.opportunitiesOverride,
      });

      logEvent("info", "mcp_tool_executed", {
        toolName,
        evidenceStatus: report.evidenceStatus,
        claimsCount: report.claims?.length ?? 0,
      });

      return {
        ok: true,
        toolName,
        readOnly: true,
        status: "ok",
        durationMs: Number((performance.now() - t0).toFixed(2)),
        data: {
          query: report.query,
          evidenceStatus: report.evidenceStatus,
          retrievalMode: report.retrievalMode,
          missingEvidenceNote: report.missingEvidenceNote,
          matchedOpportunities: report.matchedOpportunities ?? [],
          evidenceExcerpts: report.evidenceExcerpts ?? [],
          claims: report.claims ?? [],
          sources: report.sources,
          executionTrace: report.executionTrace,
        },
      };
    }

    if (toolName === "get_source_health") {
      const parsed = GetSourceHealthSchema.parse(rawArgs);
      const allHealth = await getAllSourceHealth(store);
      const sources = parsed.onlyEnabled ? allHealth.filter((s) => s.enabled) : allHealth;

      logEvent("info", "mcp_tool_executed", { toolName, sourceCount: sources.length });
      return {
        ok: true,
        toolName,
        readOnly: true,
        status: "ok",
        durationMs: Number((performance.now() - t0).toFixed(2)),
        data: { count: sources.length, sources },
      };
    }

    if (toolName === "evaluate_opportunity_fit") {
      if (!ctx.authorized) {
        return {
          ok: false,
          toolName,
          readOnly: true,
          status: "blocked_unauthorized",
          durationMs: Number((performance.now() - t0).toFixed(2)),
          error: "Authorization required to evaluate opportunity against private user profile.",
        };
      }
      const parsed = EvaluateOpportunityFitSchema.parse(rawArgs);
      const id = sanitizeExternalText(parsed.opportunityId, 120);
      const persistedOpps = ctx.opportunitiesOverride ?? (await store.getOpportunities({ includeExpired: true }));
      const opp =
        persistedOpps.find((o) => o.id === id) ?? SEED_OPPORTUNITIES.find((o) => o.id === id);

      if (!opp) {
        return {
          ok: false,
          toolName,
          readOnly: true,
          status: "not_found",
          durationMs: Number((performance.now() - t0).toFixed(2)),
          error: `Opportunity '${id}' not found.`,
        };
      }

      const profile = (await store.getUserProfile()) ?? DEFAULT_USER_PROFILE;
      const qualityScores = opp.scores;
      const personalFit = calculatePersonalFit(opp, profile);

      logEvent("info", "mcp_tool_executed", { toolName, opportunityId: id });
      return {
        ok: true,
        toolName,
        readOnly: true,
        status: "ok",
        durationMs: Number((performance.now() - t0).toFixed(2)),
        data: {
          opportunityId: opp.id,
          title: opp.title,
          qualityScore: qualityScores.totalOpportunityScore,
          isInsufficientEvidence: qualityScores.isInsufficientEvidence,
          personalFit,
        },
      };
    }

    if (toolName === "retrieve_historical_context") {
      const parsed = RetrieveHistoricalContextSchema.parse(rawArgs);
      const ranker = new BM25Ranker(
        RAW_HISTORICAL_EVENTS.filter((h) =>
          !parsed.domain || parsed.domain === "All" ? true : h.domain === parsed.domain
        ).map((h) => ({
          id: h.id,
          item: h,
          titleText: h.title,
          tagsText: `${h.domain} ${h.category}`,
          bodyText: `${h.description} ${h.impact} ${h.recurringPattern}`,
        }))
      );
      const hits = ranker.search(sanitizeExternalText(parsed.query, 250), parsed.limit ?? 3, 0.35);

      logEvent("info", "mcp_tool_executed", { toolName, hitsCount: hits.length });
      return {
        ok: true,
        toolName,
        readOnly: true,
        status: "ok",
        durationMs: Number((performance.now() - t0).toFixed(2)),
        data: {
          provenance: "curated_historical_archive",
          count: hits.length,
          precedents: hits.map((h) => ({
            id: h.item.id,
            year: h.item.year,
            title: h.item.title,
            domain: h.item.domain,
            impact: h.item.impact,
            recurringPattern: h.item.recurringPattern,
            relevanceScore: h.score,
          })),
        },
      };
    }

    if (toolName === "propose_save_opportunity") {
      const parsed = ProposeSaveOpportunitySchema.parse(rawArgs);
      if (!ctx.authorized) {
        return {
          ok: false,
          toolName,
          readOnly: false,
          status: "blocked_unauthorized",
          durationMs: Number((performance.now() - t0).toFixed(2)),
          error: "Authorization required before saving an opportunity to user workspace.",
        };
      }
      // Security boundary: human approval must originate from verified server/workstation context,
      // never from an LLM/tool caller supplying humanApproved inside args.
      if (!ctx.humanApproved) {
        return {
          ok: false,
          toolName,
          readOnly: false,
          status: "blocked_approval",
          durationMs: Number((performance.now() - t0).toFixed(2)),
          error:
            "Human approval gate: saving an opportunity is state-changing and requires server-verified humanApproved confirmation.",
        };
      }

      const id = sanitizeExternalText(parsed.opportunityId, 120);
      const now = new Date().toISOString();
      const record = {
        id: `user-opp-${Date.now()}`,
        opportunityId: id,
        status: "discovered" as const,
        notes: sanitizeExternalText(parsed.notes ?? "", 1000),
        nextAction: sanitizeExternalText(parsed.nextAction ?? "Review primary source eligibility", 300),
        targetDate: "",
        progress: 10,
        experiments: [],
        createdAt: now,
        updatedAt: now,
      };
      await store.upsertSavedOpportunity(record);

      logEvent("info", "mcp_state_change_approved_and_saved", { toolName, opportunityId: id });
      return {
        ok: true,
        toolName,
        readOnly: false,
        status: "ok",
        durationMs: Number((performance.now() - t0).toFixed(2)),
        data: { saved: true, record },
      };
    }

    return {
      ok: false,
      toolName,
      readOnly: false,
      status: "validation_error",
      durationMs: Number((performance.now() - t0).toFixed(2)),
      error: "Unhandled MCP tool route.",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      toolName,
      readOnly: isReadOnly,
      status: "validation_error",
      durationMs: Number((performance.now() - t0).toFixed(2)),
      error: message,
    };
  }
}
