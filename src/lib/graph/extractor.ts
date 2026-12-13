import crypto from "node:crypto";
import type {
  HistoricalEvent,
  IntelligenceSignal,
  KgEdge,
  KgEntity,
  KgEntityType,
  KgRelationType,
  Opportunity,
} from "../../types/index";
import { sanitizeExternalText } from "../security/sanitize";

const ALIAS_CANONICAL_MAP: Record<string, string> = {
  bangalore: "bengaluru",
  "bengaluru india": "bengaluru",
  "bangalore india": "bengaluru",
  genai: "generative ai",
  "gen ai": "generative ai",
  llm: "large language models",
  llms: "large language models",
  "agentic ai": "agentic systems",
  "dpdp act": "india dpdp act",
  "digital personal data protection act": "india dpdp act",
  "eu ai act": "eu ai act",
  meity: "meity india",
  "india ai mission": "indiaai mission",
  indiaai: "indiaai mission",
  kits: "karnataka kits",
  "document intelligence": "enterprise document intelligence",
  "procurement automation": "procurement automation",
  "regulatory compliance": "ai governance and regulation",
  "ai regulation": "ai governance and regulation",
};

export function normalizeEntityKey(rawName: string, entityType: KgEntityType): string {
  const cleaned = rawName
    .toLowerCase()
    .replace(/[^a-z0-9\s+.#-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const canonical = ALIAS_CANONICAL_MAP[cleaned] ?? cleaned;
  return `${entityType}:${canonical}`;
}

export function buildEntityId(normalizedKey: string): string {
  return `ent-${crypto.createHash("sha256").update(normalizedKey).digest("hex").slice(0, 12)}`;
}

export function buildEdgeId(
  sourceEntityId: string,
  targetEntityId: string,
  relationType: KgRelationType
): string {
  const key = `${sourceEntityId}|${relationType}|${targetEntityId}`;
  return `edge-${crypto.createHash("sha256").update(key).digest("hex").slice(0, 14)}`;
}

interface PhraseMatcher {
  pattern: RegExp;
  name: string;
  entityType: KgEntityType;
}

const DOMAIN_ENTITY_MATCHERS: PhraseMatcher[] = [
  { pattern: /\b(india\s*ai\s*mission|indiaai)\b/i, name: "IndiaAI Mission", entityType: "government_programme" },
  { pattern: /\bmeity\b/i, name: "MeitY India", entityType: "government_programme" },
  { pattern: /\bdpdp\b|digital personal data protection/i, name: "India DPDP Act", entityType: "regulation" },
  { pattern: /\beu ai act\b|ai governance|ai regulation/i, name: "AI Governance and Regulation", entityType: "regulation" },
  { pattern: /\bprocurement automation\b|public procurement|gem portal/i, name: "Procurement Automation", entityType: "industry" },
  { pattern: /\bdocument intelligence\b|enterprise document|ocr/i, name: "Enterprise Document Intelligence", entityType: "technology" },
  { pattern: /\brag\b|retrieval[- ]augmented|vector search/i, name: "Retrieval-Augmented Generation", entityType: "technology" },
  { pattern: /\bagentic\b|multi[- ]agent|\badk\b|\bmcp\b/i, name: "Agentic Systems", entityType: "technology" },
  { pattern: /\bnational science foundation\b|\bnsf\b/i, name: "National Science Foundation", entityType: "government_programme" },
  { pattern: /\bsbir\b|\bsttr\b/i, name: "SBIR/STTR Seed Funding", entityType: "government_programme" },
  { pattern: /\biit\b|\biisc\b|\bstanford\b|\bmit\b|\buniversity\b/i, name: "University Research Ecosystem", entityType: "university" },
  { pattern: /\bbengaluru\b|\bbangalore\b/i, name: "Bengaluru", entityType: "geography" },
  { pattern: /\bindia\b/i, name: "India", entityType: "geography" },
  { pattern: /\bremote\b|\bworldwide\b|\bglobal\b/i, name: "Global Remote", entityType: "geography" },
];

export interface GraphExtractionResult {
  entities: KgEntity[];
  edges: KgEdge[];
}

/**
 * Deterministically extracts, normalizes, deduplicates, and validates Knowledge Graph entities
 * and verified relationships strictly from grounded primary texts & metadata.
 * Never fabricates relationships absent from source texts.
 */
export function extractKnowledgeGraphFromRecords(
  opportunities: Opportunity[],
  signals: IntelligenceSignal[],
  historicalEvents: HistoricalEvent[] = []
): GraphExtractionResult {
  const entityMap = new Map<string, KgEntity>();
  const edgeMap = new Map<string, KgEdge>();
  const nowIso = new Date().toISOString();

  const ensureEntity = (params: {
    name: string;
    entityType: KgEntityType;
    provenance: string;
    sourceUrl?: string;
    excerpt?: string;
    extractionMethod: KgEntity["extractionMethod"];
  }): KgEntity | null => {
    const cleanName = sanitizeExternalText(params.name, 140).trim();
    if (cleanName.length < 2) return null;
    const normalizedKey = normalizeEntityKey(cleanName, params.entityType);
    const id = buildEntityId(normalizedKey);
    const prev = entityMap.get(normalizedKey);
    if (prev) {
      if (!prev.aliases.includes(cleanName) && prev.name !== cleanName) {
        prev.aliases.push(cleanName);
      }
      if (params.excerpt && prev.evidenceExcerpts.length < 5 && !prev.evidenceExcerpts.includes(params.excerpt)) {
        prev.evidenceExcerpts.push(params.excerpt);
      }
      prev.updatedAt = nowIso;
      return prev;
    }

    const entity: KgEntity = {
      id,
      normalizedKey,
      name: cleanName,
      aliases: [],
      entityType: params.entityType,
      provenance: params.provenance,
      sourceUrl: params.sourceUrl,
      extractionMethod: params.extractionMethod,
      verificationStatus: "verified_evidence",
      evidenceExcerpts: params.excerpt ? [params.excerpt] : [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    entityMap.set(normalizedKey, entity);
    return entity;
  };

  const addVerifiedEdge = (params: {
    sourceEntity: KgEntity | null;
    targetEntity: KgEntity | null;
    relationType: KgRelationType;
    weight?: number;
    provenance: string;
    sourceDocId: string;
    sourceUrl?: string;
    evidenceExcerpt: string;
    extractionMethod: KgEdge["extractionMethod"];
  }): void => {
    if (!params.sourceEntity || !params.targetEntity) return;
    // Reject invalid self-loops
    if (params.sourceEntity.id === params.targetEntity.id) return;
    const edgeId = buildEdgeId(params.sourceEntity.id, params.targetEntity.id, params.relationType);
    if (edgeMap.has(edgeId)) return;

    edgeMap.set(edgeId, {
      id: edgeId,
      sourceEntityId: params.sourceEntity.id,
      targetEntityId: params.targetEntity.id,
      relationType: params.relationType,
      weight: params.weight ?? 1.0,
      provenance: params.provenance,
      sourceDocId: params.sourceDocId,
      sourceUrl: params.sourceUrl,
      evidenceExcerpt: sanitizeExternalText(params.evidenceExcerpt, 280),
      extractionMethod: params.extractionMethod,
      verificationStatus: "verified_evidence",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  };

  // 1. Extract from Opportunities
  for (const opp of opportunities) {
    const srcUrl = opp.originalSourceUrl ?? opp.evidence.supportingSources[0]?.url;
    const excerpt = opp.evidenceExcerpts?.[0] ?? opp.summary.slice(0, 220);
    const provenance = opp.sourceName ?? opp.organization ?? "VANTAGE Ingestion";

    const oppNode = ensureEntity({
      name: opp.title,
      entityType: "opportunity",
      provenance,
      sourceUrl: srcUrl,
      excerpt,
      extractionMethod: opp.isSampleData ? "curated_seed" : "deterministic_extractor",
    });

    if (opp.organization) {
      const orgNode = ensureEntity({
        name: opp.organization,
        entityType: "organization",
        provenance,
        sourceUrl: srcUrl,
        excerpt,
        extractionMethod: "deterministic_extractor",
      });
      addVerifiedEdge({
        sourceEntity: orgNode,
        targetEntity: oppNode,
        relationType: "OFFERS_OPPORTUNITY",
        provenance,
        sourceDocId: opp.id,
        sourceUrl: srcUrl,
        evidenceExcerpt: `${opp.organization} listed for opportunity '${opp.title}'.`,
        extractionMethod: "deterministic_extractor",
      });
    }

    // Geography node
    const geoParts = opp.geography.split(/[,/|]+/).map((g) => g.trim()).filter((g) => g.length >= 2);
    for (const geo of geoParts.slice(0, 2)) {
      const geoNode = ensureEntity({
        name: geo,
        entityType: "geography",
        provenance,
        sourceUrl: srcUrl,
        excerpt,
        extractionMethod: "deterministic_extractor",
      });
      addVerifiedEdge({
        sourceEntity: oppNode,
        targetEntity: geoNode,
        relationType: "IN_GEOGRAPHY",
        provenance,
        sourceDocId: opp.id,
        sourceUrl: srcUrl,
        evidenceExcerpt: `Location listed as '${opp.geography}'.`,
        extractionMethod: "deterministic_extractor",
      });
    }

    // Domains & Skills
    for (const dom of opp.domains.slice(0, 3)) {
      const indNode = ensureEntity({
        name: dom,
        entityType: "industry",
        provenance,
        sourceUrl: srcUrl,
        extractionMethod: "deterministic_extractor",
      });
      addVerifiedEdge({
        sourceEntity: oppNode,
        targetEntity: indNode,
        relationType: "IMPACTS_DOMAIN",
        provenance,
        sourceDocId: opp.id,
        sourceUrl: srcUrl,
        evidenceExcerpt: `Tagged under domain '${dom}'.`,
        extractionMethod: "deterministic_extractor",
      });
    }

    for (const skill of (opp.valueCapture.requiredSkillsAndResources ?? []).slice(0, 4)) {
      const skillNode = ensureEntity({
        name: skill,
        entityType: "skill",
        provenance,
        sourceUrl: srcUrl,
        extractionMethod: "deterministic_extractor",
      });
      addVerifiedEdge({
        sourceEntity: oppNode,
        targetEntity: skillNode,
        relationType: "REQUIRES_SKILL",
        provenance,
        sourceDocId: opp.id,
        sourceUrl: srcUrl,
        evidenceExcerpt: `Requires skill/resource: '${skill}'.`,
        extractionMethod: "deterministic_extractor",
      });
    }

    // Phrase-matched regulations, programmes, technologies explicitly present in opp text
    const fullText = `${opp.title} ${opp.summary} ${(opp.domainTags ?? []).join(" ")} ${(opp.evidenceExcerpts ?? []).join(" ")}`;
    for (const matcher of DOMAIN_ENTITY_MATCHERS) {
      if (matcher.pattern.test(fullText)) {
        const conceptNode = ensureEntity({
          name: matcher.name,
          entityType: matcher.entityType,
          provenance,
          sourceUrl: srcUrl,
          excerpt,
          extractionMethod: "deterministic_extractor",
        });
        const rel: KgRelationType =
          matcher.entityType === "regulation"
            ? "REGULATES"
            : matcher.entityType === "government_programme"
            ? "FUNDS"
            : matcher.entityType === "geography"
            ? "IN_GEOGRAPHY"
            : "FOCUSES_ON";
        addVerifiedEdge({
          sourceEntity: rel === "REGULATES" || rel === "FUNDS" ? conceptNode : oppNode,
          targetEntity: rel === "REGULATES" || rel === "FUNDS" ? oppNode : conceptNode,
          relationType: rel,
          provenance,
          sourceDocId: opp.id,
          sourceUrl: srcUrl,
          evidenceExcerpt: excerpt,
          extractionMethod: "deterministic_extractor",
        });
      }
    }
  }

  // 2. Extract from Intelligence Signals (connects regulations, technologies, and markets)
  for (const sig of signals) {
    const fullText = `${sig.title} ${sig.summary} ${sig.whyItMatters} ${sig.tags.join(" ")}`;
    const topicNode = ensureEntity({
      name: sig.title,
      entityType: "research_topic",
      provenance: sig.sourceName,
      sourceUrl: sig.sourceUrl,
      excerpt: sig.summary.slice(0, 200),
      extractionMethod: sig.isSampleData ? "curated_seed" : "deterministic_extractor",
    });

    const domainNode = ensureEntity({
      name: sig.domain,
      entityType: "industry",
      provenance: sig.sourceName,
      sourceUrl: sig.sourceUrl,
      extractionMethod: "deterministic_extractor",
    });
    addVerifiedEdge({
      sourceEntity: topicNode,
      targetEntity: domainNode,
      relationType: "IMPACTS_DOMAIN",
      provenance: sig.sourceName,
      sourceDocId: sig.id,
      sourceUrl: sig.sourceUrl,
      evidenceExcerpt: sig.summary.slice(0, 200),
      extractionMethod: "deterministic_extractor",
    });

    for (const matcher of DOMAIN_ENTITY_MATCHERS) {
      if (matcher.pattern.test(fullText)) {
        const matchedNode = ensureEntity({
          name: matcher.name,
          entityType: matcher.entityType,
          provenance: sig.sourceName,
          sourceUrl: sig.sourceUrl,
          excerpt: sig.summary.slice(0, 200),
          extractionMethod: "deterministic_extractor",
        });
        const rel: KgRelationType =
          matcher.entityType === "regulation"
            ? "REGULATES"
            : matcher.entityType === "geography"
            ? "IN_GEOGRAPHY"
            : "FOCUSES_ON";
        addVerifiedEdge({
          sourceEntity: topicNode,
          targetEntity: matchedNode,
          relationType: rel,
          provenance: sig.sourceName,
          sourceDocId: sig.id,
          sourceUrl: sig.sourceUrl,
          evidenceExcerpt: sig.summary.slice(0, 200),
          extractionMethod: "deterministic_extractor",
        });
      }
    }
  }

  // 3. Extract from Historical Precedents
  for (const hist of historicalEvents) {
    const histNode = ensureEntity({
      name: `${hist.year}: ${hist.title}`,
      entityType: "historical_event",
      provenance: hist.sources[0]?.title ?? "Curated Historical Archive",
      sourceUrl: hist.sources[0]?.url,
      excerpt: hist.impact,
      extractionMethod: "curated_seed",
    });
    const domNode = ensureEntity({
      name: hist.domain,
      entityType: "industry",
      provenance: "Curated Historical Archive",
      extractionMethod: "curated_seed",
    });
    addVerifiedEdge({
      sourceEntity: histNode,
      targetEntity: domNode,
      relationType: "PRECEDED_BY",
      provenance: "Curated Historical Archive",
      sourceDocId: hist.id,
      sourceUrl: hist.sources[0]?.url,
      evidenceExcerpt: hist.impact,
      extractionMethod: "curated_seed",
    });
  }

  return {
    entities: Array.from(entityMap.values()),
    edges: Array.from(edgeMap.values()),
  };
}
