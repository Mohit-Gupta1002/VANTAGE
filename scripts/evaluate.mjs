import { runEvaluationSuite } from "../src/lib/evaluation/runner.ts";
import { runPhase3AgentComparison } from "../src/lib/evaluation/phase3Eval.ts";

async function main() {
  const probeAccessibility = process.argv.includes("--live-check");
  const skipPhase2 = process.argv.includes("--phase1-only");
  const includePhase3 = process.argv.includes("--phase3");
  console.log("=== VANTAGE EVALUATION SUITE ===");
  const report = await runEvaluationSuite({
    probeAccessibility,
    includePhase2: !skipPhase2,
  });
  if (includePhase3) {
    const phase3 = await runPhase3AgentComparison();
    console.log(JSON.stringify({ ...report, phase3Comparison: phase3 }, null, 2));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
}

main().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
