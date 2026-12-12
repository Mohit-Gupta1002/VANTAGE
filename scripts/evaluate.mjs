import { runEvaluationSuite } from "../src/lib/evaluation/runner.ts";

async function main() {
  const probeAccessibility = process.argv.includes("--live-check");
  const skipPhase2 = process.argv.includes("--phase1-only");
  console.log("=== VANTAGE EVALUATION SUITE ===");
  const report = await runEvaluationSuite({
    probeAccessibility,
    includePhase2: !skipPhase2,
  });
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
