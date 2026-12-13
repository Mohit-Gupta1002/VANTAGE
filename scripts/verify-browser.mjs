import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const BASE_URL = process.env.VANTAGE_BASE_URL || "http://localhost:3000";
const ADMIN_TOKEN = process.env.VANTAGE_ADMIN_TOKEN || process.env.VANTAGE_INGEST_TOKEN || "";
const CAPTURE_SCREENSHOTS = process.env.VANTAGE_CAPTURE_SCREENSHOTS === "true";

async function maybeShot(page, name) {
  if (!CAPTURE_SCREENSHOTS) return;
  const dir = path.join(process.cwd(), "docs", "screenshots");
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: false });
}

async function launchBrowser() {
  try {
    return await chromium.launch({ channel: "msedge", headless: true });
  } catch {
    return await chromium.launch({ headless: true });
  }
}

async function runBrowserVerification() {
  console.log(`=== PLAYWRIGHT BROWSER VERIFICATION (${BASE_URL}) ===`);
  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const serverErrors = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });
  page.on("response", (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  try {
    // 0. Authenticate workstation cookie session when admin token is configured
    if (ADMIN_TOKEN) {
      const authRes = await page.request.post(`${BASE_URL}/api/auth/session`, {
        data: { token: ADMIN_TOKEN },
      });
      assert.equal(authRes.ok(), true, `Workstation auth failed with HTTP ${authRes.status()}`);
      console.log("✓ Authenticated workstation session cookie verified");
    }

    // 1. Load Overview at Desktop 1440x900
    await page.goto(BASE_URL, { waitUntil: "networkidle", timeout: 30_000 });
    await page.waitForSelector("text=VANTAGE", { timeout: 10_000 });
    await page.waitForSelector("text=Live Source Adapter Health", { timeout: 10_000 });

    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert.equal(desktopOverflow, false, "Desktop layout should not overflow horizontally");
    console.log("✓ Desktop 1440x900 loaded with zero horizontal overflow");

    // 2. Test DEMO vs LIVE toggle
    await page.getByRole("button", { name: "DEMO", exact: true }).click();
    await page.waitForSelector("text=Demonstration Dataset Active", { timeout: 10_000 });
    console.log("✓ DEMO mode toggle renders explicit DEMO dataset banner");

    await page.getByRole("button", { name: /^(LIVE|CACHED)$/ }).click();
    await page.waitForSelector("text=Active Opportunities", { timeout: 10_000 });
    await maybeShot(page, "vantage-overview");
    console.log("✓ LIVE mode toggle restores live ingested opportunities");

    // 3. Test Discover Opportunities + Filter + Dossier Explanation Panel
    await page.getByRole("button", { name: "Discover Opportunities" }).click();
    await page.waitForSelector("text=Opportunity Discovery Engine", { timeout: 10_000 });
    await page.getByRole("button", { name: "Dossier" }).first().click();
    await page.waitForSelector("text=Recommendation Explanation Panel", { timeout: 10_000 });
    await page.waitForSelector("text=Why Relevant to You", { timeout: 5_000 });
    await page.waitForSelector("text=Eligibility Satisfied", { timeout: 5_000 });
    await page.waitForSelector("text=Eligibility Unknown", { timeout: 5_000 });
    await page.getByRole("button", { name: "Close modal" }).click();
    console.log("✓ Opportunity Discovery & Dossier Explanation Panel verified");

    // 4. Test Intelligence Feed & Source Registry Cards
    await page.getByRole("button", { name: "Intelligence Feed" }).click();
    await page.waitForSelector("text=Source Registry & Ingestion Status", { timeout: 10_000 });
    console.log("✓ Intelligence Feed & Source Registry verified");

    // 5. Test Keyboard Accessibility: Tab focus + Ctrl+K Research Modal
    await page.keyboard.press("Tab");
    const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? "");
    assert.ok(activeTag.length > 0, "Tab key should move focus to interactive element");

    await page.keyboard.press("Control+k");
    await page.waitForSelector("text=VANTAGE Evidence-Grounded Research Engine", { timeout: 5_000 });
    const searchPlaceholder = "Query live opportunities, grants, fellowships, AI research...";
    const inputFocused = await page.evaluate(
      (ph) => document.activeElement?.getAttribute("placeholder") === ph,
      searchPlaceholder
    );
    assert.equal(inputFocused, true, "Ctrl+K should open Research Modal and auto-focus search input");
    console.log("✓ Keyboard shortcut Ctrl+K opens and focuses Research Modal");

    // 6. Test the 5 Research Queries inside the Browser Modal
    const queries = [
      { q: "AI internships in Bengaluru", expectedBadge: /PARTIAL|GROUNDED|INSUFFICIENT/ },
      { q: "Research opportunities for undergraduate students", expectedBadge: /GROUNDED/ },
      { q: "Startup grants in India", expectedBadge: /INSUFFICIENT|PARTIAL/ },
      { q: "Upcoming hackathons and developer events", expectedBadge: /GROUNDED/ },
      { q: "underwater basket weaving championship antarctica", expectedBadge: /INSUFFICIENT/ },
    ];

    const searchInput = page.getByPlaceholder(searchPlaceholder);
    const submitBtn = page.getByRole("button", { name: "Search & Rank" });
    const modeSelect = page.getByLabel("Retrieval Mode");

    for (const item of queries) {
      await searchInput.fill(item.q);
      await submitBtn.click();
      await page.waitForSelector(`text=Evidence-Grounded Intelligence Report: ${item.q}`, {
        timeout: 15_000,
      });
      await page.waitForSelector('[data-testid="research-evidence-panel"]', { timeout: 5_000 });
      await page.waitForSelector('[data-testid="research-execution-trace"]', { timeout: 5_000 });
      const modalText = await page.locator("div.fixed.inset-0").innerText();
      assert.match(modalText, item.expectedBadge, `Query "${item.q}" badge mismatch`);
      assert.match(modalText, /Research Evidence & Grounded Claims/i, "Evidence panel header missing");
      assert.match(modalText, /Research Execution Trace/i, "Execution trace panel missing");
      console.log(`✓ Browser Research Query + Evidence Panel verified: "${item.q}"`);
    }

    // Verify retrieval mode selector works cleanly in browser (switch to bm25 & re-query)
    await modeSelect.selectOption("bm25");
    await searchInput.fill("AI hackathon");
    await submitBtn.click();
    await page.waitForSelector("text=Method: bm25", { timeout: 10_000 });
    console.log("✓ Browser Retrieval Mode selector (hybrid_rrf -> bm25) verified");

    // Verify Graph RAG mode selector in browser
    await modeSelect.selectOption("graph_rag");
    await searchInput.fill("Bengaluru AI India");
    await submitBtn.click();
    await page.waitForSelector("text=Method: graph_rag", { timeout: 10_000 });
    console.log("✓ Browser Graph RAG retrieval mode verified");
    await modeSelect.selectOption("hybrid_rrf");

    // Verify Phase 3 Agent Execution Observatory in browser (adk_multi_agent)
    const execModeSelect = page.getByLabel("Execution Mode");
    await execModeSelect.selectOption("adk_multi_agent");
    await submitBtn.click();
    await page.waitForSelector('[data-testid="agent-observatory"]', { timeout: 40_000 });
    const obsText = await page.locator('[data-testid="agent-observatory"]').innerText();
    assert.match(obsText, /Agent Execution Observatory/i, "Agent Observatory header missing");
    assert.match(obsText, /MCP Tool Invocations/i, "MCP tool invocations trace missing");
    await maybeShot(page, "vantage-research-observatory");
    console.log("✓ Browser Agent Execution Observatory (adk_multi_agent + MCP trace) verified");
    await execModeSelect.selectOption("deterministic_rag");

    // Close Research Modal via close button
    await page.locator("div.fixed.inset-0 button").first().click();

    // 6b. Verify Phase 4 Knowledge Graph Explorer & Accessible Relationship Table
    await page.getByRole("button", { name: "Knowledge Graph" }).click();
    await page.waitForSelector('[data-testid="knowledge-graph-explorer"]', { timeout: 10_000 });
    await maybeShot(page, "vantage-knowledge-graph");
    await page.getByRole("button", { name: "Accessible Table" }).click();
    await page.waitForSelector('table[role="table"]', { timeout: 5_000 });
    await page.getByRole("button", { name: "Paths View" }).click();
    console.log("✓ Knowledge Graph Explorer & Accessible Relationship Table verified");

    // 6c. Verify Phase 5 Proactive Notification Centre, Monitoring Schedule & Telemetry Modal
    await page.locator('button[aria-label*="Open proactive intelligence notifications"]').click();
    await page.waitForSelector('[data-testid="notification-centre-modal"]', { timeout: 5_000 });
    await maybeShot(page, "vantage-proactive-alerts");
    await page.getByRole("tab", { name: "Monitoring Schedule" }).click();
    await page.waitForSelector("text=Autonomous Background Scheduler", { timeout: 5_000 });
    await page.getByRole("tab", { name: "Telemetry & Hybrid Router" }).click();
    await page.waitForSelector("text=Hybrid Edge-Cloud Model Router", { timeout: 5_000 });
    await page.getByRole("button", { name: "Close proactive briefing modal" }).click();
    console.log("✓ Proactive Notification Centre, Monitoring Schedule & Telemetry modal verified");

    // 6d. WCAG 2.2 AA structural accessibility audit (skip link, main landmark, button accessible names)
    const a11yAudit = await page.evaluate(() => {
      const skip = document.querySelector('a[href="#main-content"]');
      const mainEl = document.querySelector('main#main-content');
      const unlabeledButtons = Array.from(document.querySelectorAll("button")).filter((b) => {
        const text = (b.textContent || "").trim();
        const aria = (b.getAttribute("aria-label") || b.getAttribute("title") || "").trim();
        return text.length === 0 && aria.length === 0;
      });
      return {
        hasSkipLink: Boolean(skip),
        hasMainLandmark: Boolean(mainEl),
        unlabeledButtonsCount: unlabeledButtons.length,
      };
    });
    assert.equal(a11yAudit.hasSkipLink, true, "Skip to main content link missing");
    assert.equal(a11yAudit.hasMainLandmark, true, "Main landmark #main-content missing");
    assert.equal(a11yAudit.unlabeledButtonsCount, 0, "Unlabeled interactive buttons found");
    console.log("✓ WCAG 2.2 AA structural landmarks & accessible control names verified");

    await page.getByRole("button", { name: "Profile & Settings" }).click();
    await page.waitForSelector('[data-testid="agent-memory-panel"]', { timeout: 10_000 });
    console.log("✓ Profile & Agent Memory Management panel verified");

    // 7. Test Responsive Mobile Layout (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert.equal(mobileOverflow, false, "Mobile 390px layout should not overflow horizontally");

    const menuBtn = page.getByRole("button", { name: "Toggle menu" });
    await menuBtn.click();
    await page.waitForSelector("text=Navigation", { timeout: 5_000 });
    await page.locator("div.fixed.inset-0").getByRole("button", { name: "Overview" }).click();
    console.log("✓ Mobile 390x844 responsive drawer & zero horizontal overflow verified");

    assert.equal(consoleErrors.length, 0, `Console errors observed: ${consoleErrors.join("; ")}`);
    assert.equal(pageErrors.length, 0, `Page errors observed: ${pageErrors.join("; ")}`);
    assert.equal(serverErrors.length, 0, `5xx responses observed: ${serverErrors.join("; ")}`);

    console.log("\nALL PLAYWRIGHT BROWSER & ACCESSIBILITY CHECKS PASSED!");
  } finally {
    await browser.close();
  }
}

runBrowserVerification().catch((err) => {
  console.error("Browser verification failed:", err);
  process.exit(1);
});
