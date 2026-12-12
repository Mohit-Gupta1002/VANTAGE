import type { DomainType, IntersectionHypothesis, OpportunityCategory } from "../../types/index";
import { RAW_INTERSECTIONS } from "../data/seed";
import type { IntelligenceStore } from "../storage";

const DOMAIN_SHIFTS: Record<DomainType, { change: string; trends: string[] }> = {
  "Artificial Intelligence": {
    change: "Transition from conversational interfaces to verifiable autonomous execution agents with structured tool use.",
    trends: ["Multi-agent state machines", "Post-quantum cryptanalysis", "Edge reasoning models", "Automated benchmarking"],
  },
  "Startups & VC": {
    change: "Capital allocation pivoting to capital-efficient unit economics, non-dilutive grants, and sovereign AI compute access.",
    trends: ["Non-dilutive grant stacking", "Founder-led lean engineering teams", "Vertical micro-SaaS"],
  },
  "Finance & Economics": {
    change: "High baseline capital discipline requiring clear ROI software alongside statutory reporting mandates.",
    trends: ["Mandatory audit trails", "Real-time algorithmic treasury management", "Instant cross-border settlement"],
  },
  "Education & Fellowships": {
    change: "Displacement of classical degree prerequisites by verified competency benchmarks and project-backed cohort fellowships.",
    trends: ["Open-source proof of work", "Research fellowships", "Corporate-sponsored technical cohorts"],
  },
  "Government Policy": {
    change: "Direct statutory regulation of algorithmic systems (EU AI Act, NIST PQC standards) paired with public R&D grants.",
    trends: ["Enforceable AI audit standards", "Domestic supply chain verification", "Public procurement mandates"],
  },
  "Climate & Energy": {
    change: "Grid interconnection delays pushing compute and industrial consumers toward behind-the-meter clean power.",
    trends: ["Curtailed renewable arbitrage", "Microgrid dynamic load-shedding", "Heat recovery integration"],
  },
  "Healthcare & Biotech": {
    change: "Point-of-care diagnostics, computational protein design, and decentralized biomedical grants.",
    trends: ["In-silico antibody design", "Automated clinical trial matching", "Synthetic genomics"],
  },
  "Real Estate & Infrastructure": {
    change: "Underutilized commercial real estate transitioning into edge compute nodes and micro-fulfillment hubs.",
    trends: ["Edge datacenter retrofits", "Suburban power node hosting", "Automated zoning clearance"],
  },
  "Legaltech & Operations": {
    change: "Transition from hourly billing to fixed-fee value models driving demand for provenance-cited contract review.",
    trends: ["Automated M&A discrepancy audits", "Liability indemnification scoring", "Regulatory diff tracking"],
  },
  "Competitions & Grants": {
    change: "Expansion of non-dilutive research grants, open innovation hackathons, and university commercialization awards.",
    trends: ["Autonomous grant matching", "Provenance verification", "Open challenge bounties"],
  },
};

/**
 * Generates a domain intersection hypothesis, enriching supportingEvidence with live
 * ingested signals/opportunities from storage when available.
 */
export async function analyzeDomainIntersection(
  domainA: DomainType,
  domainB: DomainType,
  filters?: {
    geography?: string;
    timeHorizon?: string;
    riskTolerance?: string;
    capital?: string;
    store?: IntelligenceStore;
  }
): Promise<IntersectionHypothesis> {
  const existing = RAW_INTERSECTIONS.find(
    (item) =>
      (item.domainA === domainA && item.domainB === domainB) ||
      (item.domainA === domainB && item.domainB === domainA)
  );

  // Query live signals/opportunities if store is supplied
  let liveEvidence: string[] = [];
  if (filters?.store) {
    try {
      const [signals, opps] = await Promise.all([
        filters.store.getSignals(),
        filters.store.getOpportunities({ includeExpired: false }),
      ]);
      const matchingSigs = signals
        .filter((s) => s.domain === domainA || s.domain === domainB)
        .slice(0, 2)
        .map((s) => `[Live Signal • ${s.sourceName}] ${s.title} (${s.sourceUrl})`);
      const matchingOpps = opps
        .filter((o) => o.domains.includes(domainA) && o.domains.includes(domainB))
        .slice(0, 2)
        .map((o) => `[Live Opportunity • ${o.sourceName ?? o.organization}] ${o.title}`);
      liveEvidence = [...matchingOpps, ...matchingSigs];
    } catch {
      // Fallback safely to static context
    }
  }

  if (existing) {
    return {
      ...existing,
      supportingEvidence:
        liveEvidence.length > 0
          ? [...liveEvidence, ...existing.supportingEvidence]
          : existing.supportingEvidence,
      evidenceTier:
        liveEvidence.length > 0 ? "Verified Signal Grounded" : "Heuristic Synthesis (Demo)",
    };
  }

  const shiftA = DOMAIN_SHIFTS[domainA] || {
    change: `Evolving market patterns and efficiency demands in ${domainA}.`,
    trends: [],
  };
  const shiftB = DOMAIN_SHIFTS[domainB] || {
    change: `Structural shifts and regulatory adjustments in ${domainB}.`,
    trends: [],
  };

  const id = `int-${domainA.toLowerCase().slice(0, 3)}-${domainB.toLowerCase().slice(0, 3)}-${Date.now()}`;
  const interactionReason = `As ${domainA} advances with ${shiftA.change.toLowerCase()}, ${domainB} is simultaneously shaped by ${shiftB.change.toLowerCase()}. Combining both reduces friction neither domain resolves independently.`;

  const unmetNeed = `A cross-disciplinary workflow or program bridging ${domainA} capabilities directly into ${domainB} execution bottlenecks.`;

  const category: OpportunityCategory =
    domainA === "Education & Fellowships" || domainB === "Education & Fellowships"
      ? "Career & Skill"
      : domainA === "Competitions & Grants" || domainB === "Competitions & Grants"
      ? "Competitions & Grants"
      : "Startup & Business";

  return {
    id,
    domainA,
    domainB,
    changesInA: shiftA.change,
    changesInB: shiftB.change,
    interactionReason,
    emergingUnmetNeed: unmetNeed,
    whoCouldBenefit: [
      `Practitioners in ${domainB} seeking technical leverage from ${domainA}`,
      `Builders with cross-domain fluency in ${domainA} and ${domainB}`,
    ],
    supportingEvidence:
      liveEvidence.length > 0
        ? liveEvidence
        : [
            `Conceptual convergence of ${shiftA.trends[0] || domainA} and ${shiftB.trends[0] || domainB} (no live ingested signals matched yet — run Live Sync to ground with external citations).`,
          ],
    unverifiedAssumptions: [
      `Target operators in ${domainB} will adopt tooling originating from ${domainA} without bespoke integration.`,
      `Willingness-to-pay or grant funding justifies validation effort.`,
    ],
    cheapTestExperiment: `Draft a 1-page problem brief showing how ${domainA} addresses a bottleneck in ${domainB}; test response rate with 15 target practitioners before writing production code.`,
    estimatedTimeframe: filters?.timeHorizon || "1-2 Years",
    evidenceTier:
      liveEvidence.length > 0 ? "Verified Signal Grounded" : "Heuristic Synthesis (Demo)",
    recommendedCategory: category,
  };
}
