import {
  getProactiveIntelligenceBriefing,
  loadSchedulerState,
  runScheduledMonitoringTick,
} from "../src/lib/scheduler/worker.ts";
import { getVantageCache } from "../src/lib/cache/redisCache.ts";
import { resetIntelligenceStore } from "../src/lib/storage/index.ts";
import { logEvent } from "../src/lib/logging/logger.ts";

const ONCE = process.argv.includes("--once");
const FORCE = process.argv.includes("--force");
const HEALTH = process.argv.includes("--health");

let stopping = false;

async function shutdown() {
  stopping = true;
  await resetIntelligenceStore();
  await getVantageCache().close();
}

process.on("SIGINT", () => {
  void shutdown().then(() => process.exit(0));
});
process.on("SIGTERM", () => {
  void shutdown().then(() => process.exit(0));
});

async function main() {
  if (HEALTH) {
    const state = await loadSchedulerState();
    console.log(JSON.stringify({ ok: true, enabled: state.config.enabled, intervalMinutes: state.config.intervalMinutes }));
    await shutdown();
    return;
  }

  logEvent("info", "vantage_background_worker_started", { once: ONCE, force: FORCE });

  if (ONCE) {
    const res = await runScheduledMonitoringTick({
      trigger: "cron_worker",
      forceRun: FORCE,
    });
    console.log(JSON.stringify(res.run, null, 2));
    await shutdown();
    return;
  }

  while (!stopping) {
    const { config } = await getProactiveIntelligenceBriefing();
    if (config.enabled || FORCE) {
      await runScheduledMonitoringTick({ trigger: "cron_worker", forceRun: FORCE });
    } else {
      logEvent("info", "vantage_background_worker_idle_disabled", {});
    }
    const waitMs = Math.max(60_000, config.intervalMinutes * 60_000);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}

main().catch(async (err) => {
  console.error("Worker execution error:", err);
  await shutdown();
  process.exit(1);
});
