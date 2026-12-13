import type {
  MonitoringScheduleConfig,
  MonitoringTopicKey,
  Opportunity,
} from "../../types/index";

export const MONITORING_TOPIC_LABELS: Record<MonitoringTopicKey, string> = {
  ai_engineering_internships: "AI Engineering Internships",
  research_university: "Research & University Programmes",
  fellowships: "Fellowships",
  startup_grants: "Startup Grants & Incubators",
  hackathons_events: "Hackathons & Developer Events",
  emerging_tech: "Emerging Technology Opportunities",
};

export function createDefaultMonitoringConfig(now = new Date().toISOString()): MonitoringScheduleConfig {
  const envEnabled = process.env.VANTAGE_SCHEDULER_ENABLED === "true";
  const envInterval = Math.max(15, Number(process.env.VANTAGE_SCHEDULER_INTERVAL_MINUTES ?? 360) || 360);
  return {
    enabled: envEnabled,
    intervalMinutes: envInterval,
    topics: {
      ai_engineering_internships: true,
      research_university: true,
      fellowships: true,
      startup_grants: true,
      hackathons_events: true,
      emerging_tech: true,
    },
    deadlineAlertWindowDays: 14,
    externalAlertsOptIn: false,
    externalChannel: "none",
    externalMaxPerDay: 2,
    updatedAt: now,
  };
}

export function classifyOpportunityTopic(opp: Opportunity): MonitoringTopicKey {
  const hay = `${opp.title} ${opp.summary} ${opp.category} ${opp.domains.join(" ")}`.toLowerCase();
  if (
    opp.category === "Competitions & Grants" &&
    /\b(grant|sbir|incubator|accelerator|startup|non-dilutive|seed funding)\b/.test(hay)
  ) {
    return "startup_grants";
  }
  if (
    /\b(fellowship|fellow|scholarship)\b/.test(hay) &&
    !/intern/.test(hay)
  ) {
    return "fellowships";
  }
  if (
    /\b(hackathon|conference|cfp|developer event|summit|contest|challenge)\b/.test(hay) ||
    opp.category === "Competitions & Grants"
  ) {
    return "hackathons_events";
  }
  if (
    /\b(university|exchange|visiting student|reu|research lab|phd|postdoc|academic)\b/.test(hay)
  ) {
    return "research_university";
  }
  if (/\b(intern|internship|apprentice|student role|trainee)\b/.test(hay) && /\b(ai|ml|machine learning|llm|software|engineering)\b/.test(hay)) {
    return "ai_engineering_internships";
  }
  return "emerging_tech";
}

export function matchesEnabledTopics(
  opp: Opportunity,
  topics: Record<MonitoringTopicKey, boolean>
): { matched: boolean; topic: MonitoringTopicKey } {
  const topic = classifyOpportunityTopic(opp);
  return { matched: Boolean(topics[topic]), topic };
}
