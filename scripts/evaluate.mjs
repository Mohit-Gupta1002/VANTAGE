import { runEvaluationSuite } from "../src/lib/evaluation/runner.ts";

async function main() {
  const probeAccessibility = process.argv.includes("--live-check");
  console.log("=== VANTAGE PHASE 1 EVALUATION SUITE ===");
  const report = await runEvaluationSuite({ probeAccessibility });
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
