import type { DomainType, OpportunityCategory, RemoteAvailability } from "../../../types/index";

export function classifyDomains(text: string, fallback: DomainType = "Artificial Intelligence"): DomainType[] {
  const t = text.toLowerCase();
  const domains = new Set<DomainType>();

  if (/\b(ai|artificial intelligence|machine learning|ml|llm|neural|agent|nlp|vision|deep learning|data science|transformer)\b/.test(t)) {
    domains.add("Artificial Intelligence");
  }
  if (/\b(startup|venture|vc|founder|seed|incubator|accelerator|yc|entrepreneur)\b/.test(t)) {
    domains.add("Startups & VC");
  }
  if (/\b(finance|fintech|economics|trading|treasury|credit|banking)\b/.test(t)) {
    domains.add("Finance & Economics");
  }
  if (/\b(fellowship|scholarship|internship|intern|university|student|exchange|visiting|academy|education|researcher)\b/.test(t)) {
    domains.add("Education & Fellowships");
  }
  if (/\b(policy|regulation|regulatory|government|nsf|federal|act|compliance|governance|public sector)\b/.test(t)) {
    domains.add("Government Policy");
  }
  if (/\b(climate|energy|solar|grid|carbon|sustainability|clean tech|battery|nuclear)\b/.test(t)) {
    domains.add("Climate & Energy");
  }
  if (/\b(health|biotech|clinical|genomic|medical|bio|therapeutics|arpa-h)\b/.test(t)) {
    domains.add("Healthcare & Biotech");
  }
  if (/\b(legal|contract|law|audit|operations|compliance)\b/.test(t)) {
    domains.add("Legaltech & Operations");
  }
  if (/\b(grant|hackathon|competition|prize|challenge|bounty|award|solicitation)\b/.test(t)) {
    domains.add("Competitions & Grants");
  }
  if (/\b(infrastructure|real estate|cloud|compute|hardware|robotics)\b/.test(t)) {
    domains.add("Real Estate & Infrastructure");
  }

  if (domains.size === 0) {
    domains.add(fallback);
  }
  return Array.from(domains).slice(0, 3);
}

export function classifyRemoteAvailability(text: string, explicitRemote?: boolean): RemoteAvailability {
  if (explicitRemote === true) return "remote";
  const t = text.toLowerCase();
  if (/\b(remote|worldwide|anywhere|online|virtual|global)\b/.test(t)) return "remote";
  if (/\bhybrid\b/.test(t)) return "hybrid";
  if (/\b(on-site|onsite|in-person|in person)\b/.test(t)) return "onsite";
  return "unknown";
}

export function inferCategoryFromText(
  text: string,
  fallback: OpportunityCategory
): OpportunityCategory {
  const t = text.toLowerCase();
  if (/\b(hackathon|grant|prize|challenge|solicitation|award|bounty|competition)\b/.test(t)) {
    return "Competitions & Grants";
  }
  if (/\b(fellowship|internship|intern|visiting|exchange|phd|postdoc|research scientist)\b/.test(t)) {
    return "Career & Skill";
  }
  if (/\b(research|paper|lab|arxiv|benchmark|preprint)\b/.test(t)) {
    return "Research & Innovation";
  }
  if (/\b(accelerator|incubator|startup|founder|seed)\b/.test(t)) {
    return "Startup & Business";
  }
  return fallback;
}
