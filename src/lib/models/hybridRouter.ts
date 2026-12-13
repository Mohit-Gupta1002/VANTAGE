import type {
  HybridRouteDecision,
  ModelTaskComplexity,
} from "../../types/index";
import { checkAiExecutionBudget } from "../security/budget";

export interface HybridRouteInput {
  taskType: ModelTaskComplexity;
  privacySensitive?: boolean;
  maxLatencyMs?: number;
  maxCostUsd?: number;
  callerAuthorized?: boolean;
  enableCloud?: boolean;
  browserNanoAvailable?: boolean;
}

/**
 * Capability-, latency-, privacy-, and cost-aware hybrid edge-cloud model router.
 * - Deterministic local processing handles extraction, classification, and ranking at $0 cost.
 * - Cloud Gemini models are selected strictly for authorized complex synthesis/reasoning when
 *   GEMINI_API_KEY is configured, privacySensitivity is false, and budgets allow.
 * - Browser Gemini Nano (Chrome Built-in AI) is reported only when the client explicitly verifies
 *   runtime capability; it is never simulated or falsely claimed on servers/unsupported browsers.
 */
export function selectHybridModelRoute(input: HybridRouteInput): HybridRouteDecision {
  const hasGeminiKey = Boolean(
    process.env.GEMINI_API_KEY?.trim() && !process.env.GEMINI_API_KEY.includes("your_")
  );
  const budget = checkAiExecutionBudget(0.015);

  // 1. Privacy-first or lightweight local tasks always stay off cloud
  if (
    input.privacySensitive ||
    input.taskType === "local_extraction" ||
    input.taskType === "local_classification" ||
    input.taskType === "local_ranking" ||
    (input.maxLatencyMs !== undefined && input.maxLatencyMs < 150) ||
    (input.maxCostUsd !== undefined && input.maxCostUsd <= 0)
  ) {
    if (input.browserNanoAvailable && !input.privacySensitive) {
      return {
        taskType: input.taskType,
        selectedBackend: "browser_prompt_api_optional",
        modelId: "chrome-gemini-nano-verified",
        rationale:
          "Device-verified browser Gemini Nano capability active for zero-cost on-device inference.",
        privacyPreservedLocal: true,
        estimatedCostUsd: 0,
        estimatedLatencyTier: "sub_150ms",
      };
    }

    return {
      taskType: input.taskType,
      selectedBackend: "deterministic_local",
      modelId: "vantage-deterministic-local-v5",
      rationale: input.privacySensitive
        ? "Privacy-sensitive payload routed strictly locally (no external model transmission)."
        : "Lightweight extraction/classification/ranking executed deterministically at zero cost.",
      privacyPreservedLocal: true,
      estimatedCostUsd: 0,
      estimatedLatencyTier: "sub_20ms",
    };
  }

  // 2. Complex cloud synthesis / agentic reasoning
  const cloudAllowed =
    (input.enableCloud ?? true) &&
    hasGeminiKey &&
    Boolean(input.callerAuthorized) &&
    budget.allowed;

  if (cloudAllowed) {
    const modelId = process.env.VANTAGE_GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
    return {
      taskType: input.taskType,
      selectedBackend: "cloud_gemini",
      modelId,
      rationale: "Authorized complex synthesis/reasoning routed to cloud Gemini with budget guardrails.",
      privacyPreservedLocal: false,
      estimatedCostUsd: 0.015,
      estimatedLatencyTier: "cloud_1s_plus",
    };
  }

  // 3. Explicit offline fallback disclosure
  const reason = !hasGeminiKey
    ? "GEMINI_API_KEY not configured"
    : !input.callerAuthorized
    ? "workstation authorization required for cloud models"
    : !budget.allowed
    ? budget.reason ?? "budget cap reached"
    : "cloud execution disabled";

  return {
    taskType: input.taskType,
    selectedBackend: "deterministic_local",
    modelId: "vantage-extractive-fallback-v2",
    rationale: `Cloud synthesis bypassed (${reason}); executing deterministic grounded fallback.`,
    privacyPreservedLocal: true,
    estimatedCostUsd: 0,
    estimatedLatencyTier: "sub_150ms",
    fallbackDisclosure: `Hybrid router selected offline deterministic fallback (${reason}).`,
  };
}
