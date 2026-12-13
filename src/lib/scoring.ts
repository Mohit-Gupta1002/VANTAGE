import type {
  FitExplanation,
  Opportunity,
  PersonalFitAnalysis,
  ScoreDimensions,
  UserProfile,
} from "../types/index";

export const SCORING_WEIGHTS = {
  evidenceQuality: 0.25,
  problemStrength: 0.20,
  timingMomentum: 0.15,
  feasibility: 0.15,
  valueCreation: 0.15,
  strategicDifferentiation: 0.10,
} as const;

export const INSUFFICIENT_EVIDENCE_THRESHOLD = 40;

export interface DimensionInputs {
  evidenceQuality: number;
  problemStrength: number;
  timingMomentum: number;
  feasibility: number;
  valueCreation: number;
  strategicDifferentiation: number;
  dimensionReasoning?: Partial<ScoreDimensions["dimensionReasoning"]>;
  sourceCount?: number;
}

/**
 * Calculates weighted opportunity score based on the 6 standard dimensions.
 * Strictly adheres to 25/20/15/15/15/10 breakdown.
 */
export function calculateOpportunityScore(inputs: DimensionInputs): ScoreDimensions {
  const clamp = (val: number) => Math.max(0, Math.min(100, Math.round(val)));

  const eq = clamp(inputs.evidenceQuality);
  const ps = clamp(inputs.problemStrength);
  const tm = clamp(inputs.timingMomentum);
  const fe = clamp(inputs.feasibility);
  const vc = clamp(inputs.valueCreation);
  const sd = clamp(inputs.strategicDifferentiation);

  const weightedTotal = Math.round(
    eq * SCORING_WEIGHTS.evidenceQuality +
      ps * SCORING_WEIGHTS.problemStrength +
      tm * SCORING_WEIGHTS.timingMomentum +
      fe * SCORING_WEIGHTS.feasibility +
      vc * SCORING_WEIGHTS.valueCreation +
      sd * SCORING_WEIGHTS.strategicDifferentiation
  );

  const isInsufficient =
    eq < INSUFFICIENT_EVIDENCE_THRESHOLD ||
    (inputs.sourceCount !== undefined && inputs.sourceCount === 0);

  return {
    evidenceQuality: eq,
    problemStrength: ps,
    timingMomentum: tm,
    feasibility: fe,
    valueCreation: vc,
    strategicDifferentiation: sd,
    totalOpportunityScore: weightedTotal,
    isInsufficientEvidence: isInsufficient,
    dimensionReasoning: {
      evidenceQuality:
        inputs.dimensionReasoning?.evidenceQuality ||
        (isInsufficient
          ? "Critical lack of verified primary datasets or independent citations."
          : `Supported by verifiable external sources with ${eq}/100 rigor.`),
      problemStrength:
        inputs.dimensionReasoning?.problemStrength ||
        `Acute economic, structural, or career bottleneck with ${ps}/100 severity.`,
      timingMomentum:
        inputs.dimensionReasoning?.timingMomentum ||
        `Catalyzed by recent regulatory, technological, or capital inflection points (${tm}/100).`,
      feasibility:
        inputs.dimensionReasoning?.feasibility ||
        `Execution friction evaluated at ${fe}/100 based on resource requirements and technical difficulty.`,
      valueCreation:
        inputs.dimensionReasoning?.valueCreation ||
        `Long-term upside leverage and value retention potential assessed at ${vc}/100.`,
      strategicDifferentiation:
        inputs.dimensionReasoning?.strategicDifferentiation ||
        `Barrier against crowded competitor entry and commoditization rated at ${sd}/100.`,
    },
  };
}

function extractSkillTokens(skills: string[]): string[] {
  const tokens = new Set<string>();
  for (const s of skills) {
    const clean = s.toLowerCase().trim();
    if (clean.length >= 2) tokens.add(clean);
    for (const part of clean.split(/[\s/,&+-]+/)) {
      if (part.length >= 2 && !["and", "the", "for", "with"].includes(part)) {
        tokens.add(part);
      }
    }
  }
  return Array.from(tokens);
}

function evaluateEligibility(
  opportunity: Pick<
    Opportunity,
    "eligibilityCriteria" | "geography" | "remoteAvailability" | "category" | "isExpired" | "deadline"
  >,
  profile: UserProfile
): {
  satisfied: string[];
  unknown: string[];
  gaps: string[];
  matchScore: number;
} {
  const satisfied: string[] = [];
  const unknown: string[] = [];
  const gaps: string[] = [];
  let matchScore = 60;

  if (opportunity.isExpired) {
    gaps.push(`Deadline (${opportunity.deadline ?? "past date"}) has expired.`);
    matchScore -= 35;
  } else if (opportunity.deadline) {
    satisfied.push(`Active submission window open until ${opportunity.deadline}.`);
    matchScore += 10;
  } else {
    unknown.push("Application/submission deadline not specified by source.");
  }

  const criteria = opportunity.eligibilityCriteria ?? [];
  const geoLower = opportunity.geography.toLowerCase();
  const profileGeoLower = profile.geography.toLowerCase();

  if (
    opportunity.remoteAvailability === "remote" ||
    geoLower.includes("global") ||
    geoLower.includes("online") ||
    geoLower.includes("worldwide") ||
    geoLower.includes("remote") ||
    geoLower.includes(profileGeoLower) ||
    profileGeoLower
      .split(/[\s,&/]+/)
      .some((tok) => tok.length >= 3 && geoLower.includes(tok))
  ) {
    satisfied.push(`Geographic/remote fit compatible (${opportunity.geography}).`);
    matchScore += 12;
  } else if (geoLower === "unknown" || !geoLower) {
    unknown.push("Geographic restriction not stated by source.");
  } else {
    unknown.push(`Verify regional eligibility for ${opportunity.geography} (profile: ${profile.geography}).`);
    matchScore -= 8;
  }

  if (criteria.length === 0) {
    unknown.push("Detailed applicant eligibility rules not provided in source metadata.");
  } else {
    for (const criterion of criteria) {
      const cLower = criterion.toLowerCase();
      if (cLower.includes("invite-only")) {
        unknown.push(`Invite-only check required: ${criterion}`);
        matchScore -= 10;
      } else if (cLower.includes("us ") || cLower.includes("domestic entity") || cLower.includes("sbir")) {
        if (profileGeoLower.includes("north america") || profileGeoLower.includes("united states")) {
          satisfied.push(criterion);
          matchScore += 6;
        } else {
          unknown.push(`Verify domestic/entity eligibility: ${criterion}`);
        }
      } else if (cLower.includes("remote")) {
        satisfied.push(criterion);
        matchScore += 5;
      } else {
        unknown.push(criterion);
      }
    }
  }

  return {
    satisfied,
    unknown,
    gaps,
    matchScore: Math.max(10, Math.min(100, matchScore)),
  };
}

/**
 * Calculates Personal Fit Score (0-100) independently from Opportunity Quality Score.
 * Evaluates skills alignment, eligibility, timing/deadline urgency, geographic compatibility,
 * financial feasibility, and strategic impact, returning a full transparent explanation.
 */
export function calculatePersonalFit(
  opportunity: Pick<
    Opportunity,
    | "title"
    | "summary"
    | "category"
    | "domains"
    | "domainTags"
    | "geography"
    | "remoteAvailability"
    | "deadline"
    | "isExpired"
    | "eligibilityCriteria"
    | "evidenceExcerpts"
    | "sourceName"
    | "originalSourceUrl"
    | "valueCapture"
    | "evidence"
    | "scores"
  >,
  profile: UserProfile
): PersonalFitAnalysis {
  const whyItMatches: string[] = [];
  const advantagesPossessed: string[] = [];
  const skillGaps: string[] = [];
  const suitabilityRisks: string[] = [];

  const searchableRequired = [
    ...opportunity.valueCapture.requiredSkillsAndResources,
    ...(opportunity.domainTags ?? []),
    ...opportunity.domains,
    opportunity.title,
    opportunity.summary ?? "",
  ]
    .join(" ")
    .toLowerCase();

  // 1. Skills & Interest Alignment (0 - 100)
  const matchedSkills = profile.skills.filter((skill) => {
    const tokens = extractSkillTokens([skill]);
    return tokens.some((t) => searchableRequired.includes(t));
  });
  const matchedInterests = profile.interests.filter((interest) => {
    const tokens = extractSkillTokens([interest]);
    return tokens.some((t) => t.length >= 4 && searchableRequired.includes(t));
  });

  let skillsAlignment = 40;
  if (matchedSkills.length > 0) {
    skillsAlignment = Math.min(98, 52 + matchedSkills.length * 14);
    advantagesPossessed.push(`Skill overlap: ${matchedSkills.join(", ")}`);
    whyItMatches.push(
      `Direct alignment with your skills (${matchedSkills.slice(0, 3).join(", ")}) reduces ramp-up time.`
    );
  } else {
    skillsAlignment = 30;
    skillGaps.push("No direct keyword overlap with listed skills; plan upskilling or partner collaboration.");
  }
  if (matchedInterests.length > 0) {
    skillsAlignment = Math.min(100, skillsAlignment + 10);
    whyItMatches.push(`Matches strategic interest area: ${matchedInterests[0]}.`);
  }

  // 2. Eligibility Match (0 - 100)
  const eligibility = evaluateEligibility(opportunity, profile);
  if (eligibility.gaps.length > 0) {
    suitabilityRisks.push(...eligibility.gaps);
  }

  // 3. Timing & Deadline Urgency (0 - 100)
  let timingUrgency = 60;
  let whyNow = "Active listing with no fixed deadline stated by source.";
  if (opportunity.isExpired) {
    timingUrgency = 15;
    whyNow = `Submission deadline (${opportunity.deadline}) has passed; use for benchmarking or next cycle prep.`;
  } else if (opportunity.deadline) {
    const daysLeft = Math.ceil((Date.parse(opportunity.deadline) - Date.now()) / 86_400_000);
    if (daysLeft <= 14) {
      timingUrgency = 95;
      whyNow = `Urgent window: ${Math.max(0, daysLeft)} day(s) remaining before deadline (${opportunity.deadline}).`;
    } else if (daysLeft <= 45) {
      timingUrgency = 85;
      whyNow = `Optimal preparation window: ${daysLeft} days remaining until ${opportunity.deadline}.`;
    } else {
      timingUrgency = 70;
      whyNow = `Upcoming deadline on ${opportunity.deadline} (${daysLeft} days out) allows thorough validation.`;
    }
  }

  // 4. Geographic & Remote Compatibility (0 - 100)
  const geoLower = opportunity.geography.toLowerCase();
  const profileGeoLower = profile.geography.toLowerCase();
  let geographicCompatibility = 55;
  if (
    opportunity.remoteAvailability === "remote" ||
    geoLower.includes("remote") ||
    geoLower.includes("global") ||
    geoLower.includes("online")
  ) {
    geographicCompatibility = 92;
    advantagesPossessed.push(`Remote/global accessibility (${opportunity.geography}) fits distributed execution.`);
  } else if (
    geoLower.includes("bengaluru") ||
    geoLower.includes("bangalore") ||
    geoLower.includes("india")
  ) {
    geographicCompatibility = profileGeoLower.includes("india") || profileGeoLower.includes("bengaluru") ? 95 : 72;
    whyItMatches.push(`Priority ecosystem match (${opportunity.geography}).`);
  } else if (
    profileGeoLower
      .split(/[\s,&/]+/)
      .some((tok) => tok.length >= 3 && geoLower.includes(tok))
  ) {
    geographicCompatibility = 88;
  } else {
    geographicCompatibility = 45;
    suitabilityRisks.push(`Location (${opportunity.geography}) differs from profile geography (${profile.geography}).`);
  }

  // 5. Financial Feasibility & Time Bandwidth (0 - 100)
  let financialFeasibility = 70;
  const hasCapitalBarrier = opportunity.valueCapture.potentialBarriers.some((b) =>
    /capital|hardware|millions|wet lab|high cost/i.test(b)
  );
  if (profile.capitalRange === "Bootstrap (<$1k)" && hasCapitalBarrier) {
    financialFeasibility = 35;
    suitabilityRisks.push("High capital or hardware barrier conflicts with Bootstrap (<$1k) budget.");
  } else if (opportunity.category === "Competitions & Grants") {
    financialFeasibility = 92;
    whyItMatches.push("Non-dilutive grant/competition structure fits lean capital constraints.");
  } else if (profile.availableHours >= 20) {
    financialFeasibility = 82;
    advantagesPossessed.push(`Weekly bandwidth (${profile.availableHours}h/wk) supports focused execution.`);
  } else if (profile.availableHours < 12 && opportunity.category === "Startup & Business") {
    financialFeasibility = 48;
    suitabilityRisks.push(`Limited weekly hours (${profile.availableHours}h/wk) constrain venture-scale execution.`);
  }

  // 6. Strategic Learning & Career/Business Impact (0 - 100)
  let strategicImpact = 65;
  if (
    (profile.workDNA.archetype === "Builder / Architect" &&
      (opportunity.category === "Startup & Business" ||
        opportunity.category === "Competitions & Grants" ||
        opportunity.category === "Research & Innovation")) ||
    (profile.workDNA.archetype === "Researcher / Theorist" &&
      (opportunity.category === "Research & Innovation" || opportunity.category === "Career & Skill"))
  ) {
    strategicImpact = 86;
    advantagesPossessed.push(`Aligns with ${profile.workDNA.archetype} Work DNA.`);
  }
  if (opportunity.evidence.counterEvidence.length > 1 && profile.riskTolerance === "Conservative") {
    strategicImpact -= 12;
    suitabilityRisks.push("Multiple counter-evidence risks conflict with Conservative risk posture.");
  }

  const weightedFit = Math.round(
    skillsAlignment * 0.30 +
      eligibility.matchScore * 0.20 +
      timingUrgency * 0.15 +
      geographicCompatibility * 0.15 +
      financialFeasibility * 0.10 +
      strategicImpact * 0.10
  );

  const finalFitScore = Math.max(15, Math.min(98, weightedFit));

  let recommendedNextStep =
    "Verify full eligibility requirements at the primary source URL before committing sprint hours.";
  if (opportunity.isExpired) {
    recommendedNextStep =
      "Archive or study past winners/criteria to prepare early for the next cycle.";
  } else if (finalFitScore >= 75) {
    recommendedNextStep =
      opportunity.category === "Competitions & Grants"
        ? "Verify eligibility checklist and begin drafting submission/prototype for the active window."
        : "Execute a 7-day validation sprint: contact 5 target users or submit a targeted application.";
  } else if (finalFitScore < 50) {
    recommendedNextStep =
      "Resolve skill or eligibility gaps first before allocating significant time.";
  }

  const supportingEvidence =
    opportunity.evidenceExcerpts && opportunity.evidenceExcerpts.length > 0
      ? opportunity.evidenceExcerpts
      : opportunity.evidence.supportingSources.map(
          (s) => `${s.publisher}: ${s.title}${s.quote ? ` — "${s.quote}"` : ""}`
        );

  const explanation: FitExplanation = {
    whyRelevant:
      whyItMatches[0] ??
      `Aligned with ${opportunity.domains.join(" / ")} in ${opportunity.geography}.`,
    supportingEvidence:
      supportingEvidence.length > 0
        ? supportingEvidence
        : ["No primary excerpt available; inspect source URL directly."],
    eligibilitySatisfied: eligibility.satisfied,
    eligibilityUnknown: eligibility.unknown,
    whyNow,
    nextAction: recommendedNextStep,
    scoringBreakdownNote: `Opportunity Quality (${opportunity.scores?.totalOpportunityScore ?? "N/A"}/100) uses deterministic 25/20/15/15/15/10 weights; Personal Fit (${finalFitScore}/100) weights Skills (30%), Eligibility (20%), Timing (15%), Geography (15%), Feasibility (10%), Impact (10%).`,
    fitComponents: {
      skillsAlignment,
      eligibilityMatch: eligibility.matchScore,
      timingUrgency,
      geographicCompatibility,
      financialFeasibility,
      strategicImpact,
    },
  };

  return {
    personalFitScore: finalFitScore,
    whyItMatches:
      whyItMatches.length > 0
        ? whyItMatches
        : ["Relevant to your strategic domains and target horizons."],
    advantagesPossessed:
      advantagesPossessed.length > 0
        ? advantagesPossessed
        : ["General technical foundation applicable to this domain."],
    skillGaps:
      skillGaps.length > 0
        ? skillGaps
        : ["Verify domain-specific rubric or regulatory requirements."],
    suitabilityRisks:
      suitabilityRisks.length > 0
        ? suitabilityRisks
        : ["Standard execution and competition selection risks apply."],
    recommendedNextStep,
    explanation,
  };
}
