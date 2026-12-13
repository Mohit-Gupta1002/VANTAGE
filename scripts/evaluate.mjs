import { runEvaluationSuite } from "../src/lib/evaluation/runner.ts";
import { runPhase3AgentComparison } from "../src/lib/evaluation/phase3Eval.ts";
import { runPhase4Evaluation } from "../src/lib/evaluation/phase4Eval.ts";
import { runPhase5FinalEvaluation } from "../src/lib/evaluation/phase5Eval.ts";
import { getVantageCache } from "../src/lib/cache/redisCache.ts";
import { resetIntelligenceStore } from "../src/lib/storage/index.ts";

async function main() {
  const probeAccessibility = process.argv.includes("--live-check");
  const skipPhase2 = process.argv.includes("--phase1-only");
  const includePhase3 = process.argv.includes("--phase3");
  const includePhase4 = process.argv.includes("--phase4");
  const includePhase5 = process.argv.includes("--phase5");
  console.log("=== VANTAGE EVALUATION SUITE ===");
  const report = await runEvaluationSuite({
    probeAccessibility,
    includePhase2: !skipPhase2,
  });
  const output = { ...report };
  if (includePhase3 || includePhase4 || includePhase5) {
    output.phase3Comparison = await runPhase3AgentComparison();
  }
  if (includePhase4 || includePhase5) {
    output.phase4Evaluation = await runPhase4Evaluation();
  }
  if (includePhase5) {
    output.phase5FinalEvaluation = await runPhase5FinalEvaluation();
  }
  console.log(JSON.stringify(output, null, 2));
}

main()
  .catch((err) => {
    console.error("Evaluation failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await resetIntelligenceStore();
    await getVantageCache().close();
  });
