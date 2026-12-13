import { runEvaluationSuite } from "../src/lib/evaluation/runner.ts";
import { runPhase3AgentComparison } from "../src/lib/evaluation/phase3Eval.ts";
import { runPhase4Evaluation } from "../src/lib/evaluation/phase4Eval.ts";

async function main() {
  const probeAccessibility = process.argv.includes("--live-check");
  const skipPhase2 = process.argv.includes("--phase1-only");
  const includePhase3 = process.argv.includes("--phase3");
  const includePhase4 = process.argv.includes("--phase4");
  console.log("=== VANTAGE EVALUATION SUITE ===");
  const report = await runEvaluationSuite({
    probeAccessibility,
    includePhase2: !skipPhase2,
  });
  const output = { ...report };
  if (includePhase3 || includePhase4) {
    output.phase3Comparison = await runPhase3AgentComparison();
  }
  if (includePhase4) {
    output.phase4Evaluation = await runPhase4Evaluation();
  }
  console.log(JSON.stringify(output, null, 2));
}

main().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
