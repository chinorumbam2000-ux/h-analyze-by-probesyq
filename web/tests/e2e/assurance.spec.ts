// Analytical assurance and executive interpretation in the browser (ADR-012), at every viewport of
// playwright.config.ts: "Interpret this chart", the Overview key findings, the page-level
// "Analytical checks passed" and data-reliability indicators, the Technical proof assurance section, the workspace Executive Summary and its print
// view, filter = chart click = summary = Ask, the Data Quality section and a Parquet upload.
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { parquetWriteBuffer } from "hyparquet-writer";
import { FORBIDDEN_WORDS } from "../../src/interpret/contract";

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

async function noHorizontalScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(1);
}

/** No interpretation text may use a word the statistical contract forbids. */
async function noForbiddenWords(el: Locator) {
  const text = (await el.innerText()).toLowerCase();
  for (const w of FORBIDDEN_WORDS) expect(text, `forbidden word "${w}"`).not.toMatch(new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u"));
}

async function openSyntheticEd(page: Page) {
  await page.goto("./#/workspace");
  await page.getByRole("button", { name: "Try with synthetic ED data" }).click();
  await page.getByTestId("ws-to-mapping").click({ timeout: 30_000 });
  await page.getByTestId("ws-calendar").getByText("Yes", { exact: true }).click();
  await page.getByTestId("ws-confirm-mapping").click();
  await page.getByTestId("ws-build").click({ timeout: 30_000 });
  await expect(page.getByTestId("exec-summary")).toBeVisible({ timeout: 30_000 });
}

test.describe("Executive interpretation on the public dashboard", () => {
  test("Interpret this chart opens a compact, rule-based interpretation", async ({ page }) => {
    const errors = watchConsole(page);
    await page.goto("./#/lab");
    const card = page.locator("[data-visual=lab_first_last_by_priority]");
    await expect(card.getByTestId("card-subtitle")).toContainText("9,202 eligible tests");
    const btn = card.getByTestId("interpret-btn");
    await expect(btn).toHaveAttribute("aria-expanded", "false");
    await btn.click();
    await expect(btn).toHaveAttribute("aria-expanded", "true");
    const panel = card.getByTestId("interpret-panel");
    await expect(panel.getByTestId("interp-finding")).toContainText("Routine has the highest median");
    await expect(panel.getByTestId("interp-finding")).toContainText("79.0 min (n = 3,945)");
    await expect(panel.getByTestId("interp-meaning")).toContainText("1 of 2 groups has a median within the illustrative target");
    await expect(panel.getByTestId("interp-decision")).toContainText(/^Decision consideration\s*Investigate/i);
    await expect(panel.getByTestId("interp-reliability")).toContainText("Moderate");
    await expect(panel.getByTestId("interp-limitations")).toContainText("association, not a cause");
    await expect(panel).toContainText("no AI language model");
    await noForbiddenWords(panel);
    await noHorizontalScroll(page);
    await panel.getByRole("button", { name: "Close interpretation" }).click();
    await expect(panel).toHaveCount(0);
    // KPI tiles and tables carry no interpretation.
    await expect(page.locator("[data-visual=kpi_lab_volume] [data-testid=interpret-btn]")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a bottleneck interpretation describes where time accumulates, never why", async ({ page }) => {
    await page.goto("./#/bottlenecks");
    const card = page.locator("[data-visual=ed_stage_mean]");
    await card.getByTestId("interpret-btn").click();
    const panel = card.getByTestId("interpret-panel");
    await expect(panel).toHaveAttribute("data-kind", "bottleneck");
    await expect(panel.getByTestId("interp-finding")).toContainText("largest share");
    await expect(panel).not.toContainText(/because|caused by|leads to/i);
    await noForbiddenWords(panel);
  });

  test("indicators explain verification (once per page) and reliability (per chart)", async ({ page, request }) => {
    const res = await request.get("./data/analytical_assurance.json");
    await page.goto("./#/lab");
    const card = page.locator("[data-visual=lab_first_last_by_priority]");
    const rel = card.getByTestId("reliability");
    await expect(rel).toContainText("Reliability: Moderate");
    await rel.focus();
    await expect(rel.getByRole("tooltip")).toBeVisible();
    await expect(rel.getByRole("tooltip")).toContainText("9,202 eligible tests");
    await expect(rel.getByRole("tooltip")).toContainText("not statistical confidence");
    // No per-chart verification badge: one page-level indicator, with the exact scope in its tooltip.
    await expect(page.getByTestId("verified")).toHaveCount(0);
    const indicator = page.getByTestId("assurance-indicator");
    if (res.ok() && (await res.json()).status === "passed") {
      const a = await res.json();
      await expect(indicator).toHaveCount(1);
      await expect(indicator).toContainText("Analytical checks passed");
      await indicator.focus();
      await expect(indicator.getByRole("tooltip")).toBeVisible();
      await expect(indicator.getByRole("tooltip")).toContainText(`${a.comparisons.total.toLocaleString("en-US")} comparisons, 0 failed`);
      await expect(indicator.getByRole("tooltip")).toContainText("Volume, coverage and pipeline counts are checked by the pipeline's data tests");
      await expect(indicator).not.toContainText(/certified|100% accurate|clinically validated/i);
      // Each chart's details say whether its calculation is covered.
      await card.getByTestId("card-menu").click();
      await page.getByRole("menuitem", { name: "Details and limitations" }).click();
      await expect(card.getByTestId("card-details")).toContainText("Calculation covered by the cross-engine analytical assurance tests.");
    } else {
      // Without a passing assurance artifact nothing claims verification.
      await expect(indicator).toHaveCount(0);
    }
    await noHorizontalScroll(page);
  });

  test("Overview key findings are the charts' own interpretations, in page order", async ({ page }) => {
    const errors = watchConsole(page);
    await page.goto("./#/overview");
    const findings = page.getByTestId("key-finding");
    await expect(findings).toHaveCount(4);
    const keys = await findings.evaluateAll((els) => els.map((e) => e.getAttribute("data-finding-for")!));
    expect(keys).toEqual(["ed_los_by_acuity", "lab_first_by_priority", "ed_los_target_status", "ed_stage_split"]);
    for (const key of keys) {
      const text = (await page.locator(`[data-testid=key-finding][data-finding-for=${key}] [data-testid=key-finding-text]`).innerText()).trim();
      const card = page.locator(`[data-testid=visual-card][data-visual=${key}]`);
      await card.getByTestId("interpret-btn").click();
      await expect(card.getByTestId("interp-finding").locator("p")).toHaveText(text);
    }
    await noForbiddenWords(page.getByTestId("key-findings"));
    await noHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test("Technical proof reports the build's analytical assurance", async ({ page, request }) => {
    const res = await request.get("./data/analytical_assurance.json");
    await page.goto("./");
    await page.getByRole("button", { name: "About & technical proof" }).click();
    await page.getByRole("tab", { name: /technical proof/i }).click();
    if (res.ok()) {
      const a = await res.json();
      const list = page.getByTestId("assurance-list");
      await expect(page.getByTestId("assurance-status")).toHaveText("Calculation verification: Passed · Analytical checks: Passed");
      await expect(list).toContainText(`Version ${a.contract_version}`);
      await expect(list).toContainText(`${a.comparisons.total.toLocaleString("en-US")} compared · 0 failed`);
      await expect(list).not.toContainText(/certified|100% accurate|clinically validated/i);
    } else {
      await expect(page.getByTestId("assurance-missing")).toBeVisible();
    }
  });
});

test.describe("Executive Summary in the Healthcare Data Workspace", () => {
  test("My Analysis leads with a rule-based Executive Summary", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchConsole(page);
    await openSyntheticEd(page);
    const summary = page.getByTestId("exec-summary");
    await expect(page.getByTestId("exec-scope")).toContainText("413 eligible encounters from 422 source rows");
    await expect(page.getByTestId("exec-scope")).toContainText("Period: 2026-01-05 to 2026-03-29");
    const findings = page.getByTestId("exec-finding");
    const n = await findings.count();
    expect(n).toBeGreaterThanOrEqual(3);
    expect(n).toBeLessThanOrEqual(5);
    await expect(findings.first()).toHaveAttribute("data-kind", "primary");
    await expect(findings.first()).toContainText("206.0 min");
    await expect(summary.locator("[data-kind=bottleneck]")).toContainText("81.1%");
    await noForbiddenWords(summary);
    // Hierarchy: summary, headline figures, then sections; technical detail collapsed.
    const order = await page.evaluate(() =>
      ["exec-summary", "ws-kpis", "ws-quality-section", "ws-detail"].map((id) => document.querySelector(`[data-testid=${id}]`)!.getBoundingClientRect().top),
    );
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    await expect(page.getByTestId("ws-detail")).not.toHaveAttribute("open", "");
    await expect(page.getByTestId("ws-method")).not.toHaveAttribute("open", "");
    // Data quality in board language, with the technical code available.
    const dq = page.getByTestId("ws-quality-section");
    // Executive first: the accounting and the most material issue; reason codes one click away.
    await expect(dq.getByTestId("quality-summary")).toContainText("Most material issue");
    await expect(dq.getByTestId("quality-table")).not.toBeVisible();
    await dq.getByText(/^Detailed quality findings/).click();
    await expect(dq.getByTestId("quality-table")).toContainText("Required provider assessment is missing");
    await expect(dq.getByTestId("quality-codes")).not.toBeVisible();
    await dq.getByText("Technical codes").click();
    await expect(dq.getByTestId("quality-codes")).toContainText("missing:");
    await noHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test("the print view carries the summary, figures and provenance, never row data", async ({ page }) => {
    test.setTimeout(120_000);
    await openSyntheticEd(page);
    await page.getByTestId("ws-export").click();
    await page.getByTestId("exec-print").click();
    const view = page.getByTestId("exec-print-view");
    await expect(view).toBeVisible();
    await page.getByTestId("exec-title").fill("Quarterly ED flow review");
    await expect(view.locator("h1")).toHaveText("Quarterly ED flow review");
    for (const text of ["Headline figures", "Key findings", "Decision considerations", "Data quality", "Limitations", "statistical contract 1.0.0", "no AI language model"]) {
      await expect(view).toContainText(text);
    }
    await expect(view).toContainText("Period: 2026-01-05 to 2026-03-29");
    await expect(view).not.toContainText(/sample_ed|\.csv|\.xlsx/i);
    // Aggregates only: no source identifiers are printed.
    await expect(view).not.toContainText(/\bE\d{4,}\b/);
    await expect(page.getByTestId("exec-print-now")).toBeVisible();
    await noHorizontalScroll(page);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(view).toHaveCount(0);
    await expect(page.getByTestId("exec-summary")).toBeVisible();
  });

  test("a filter, a chart click, the summary and Ask agree", async ({ page, isMobile }) => {
    test.setTimeout(120_000);
    await openSyntheticEd(page);
    if (isMobile) {
      await page.getByTestId("ws-filter-value").selectOption({ index: 1 });
    } else {
      // First bar of the first series in the group chart (categorical colour 1).
      const bars = page.locator('[data-visual=by_department] [data-testid=echart] svg path[fill="#257de0"]');
      await expect(bars.first()).toBeVisible();
      await bars.first().click({ force: true });
    }
    const select = page.getByTestId("ws-filter-value");
    await expect(select).not.toHaveValue("");
    const value = (await select.evaluate((s: HTMLSelectElement) => s.selectedOptions[0].text)).replace(/ \([\d,]+\)$/, "");
    const dim = (await page.locator("label[for=ws-fval]").innerText()).trim();
    await expect(page.getByTestId("exec-scope")).toContainText(`with ${dim} = ${value}.`);
    await expect(page.getByTestId("mode-badge").first()).toBeVisible();
    // The most important finding is the first finding after the headline (docs/interpretation.md).
    const findings = page.getByTestId("exec-finding");
    const important = (await findings.count()) > 1 ? findings.nth(1) : findings.first();
    const statement = (await important.locator(".brief-text").innerText()).trim();
    // Ask, given the same filter, states the same finding from the same result.
    await page.getByTestId("ws-ask").click();
    const input = page.getByLabel("Ask a question about your analysis");
    await input.fill(`What is the most important finding for ${value}?`);
    await input.press("Enter");
    const answer = page.getByTestId("ask-answer").last();
    await expect(answer).toHaveAttribute("data-intent", "ws_interpret_important");
    await expect(answer.getByTestId("ask-headline")).toHaveText(statement);
  });

  test("a Parquet file is decoded locally and analysed", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchConsole(page);
    const n = 120;
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
    const start = (i: number) => Date.UTC(2026, 0, 5, i % 24, (i * 7) % 60);
    const columnData = [
      { name: "encounter_id", data: Array.from({ length: n }, (_, i) => `E${1000 + i}`) },
      { name: "acuity", data: Array.from({ length: n }, (_, i) => `ESI ${1 + (i % 5)}`) },
      { name: "arrival_time", data: Array.from({ length: n }, (_, i) => iso(start(i))) },
      { name: "provider_time", data: Array.from({ length: n }, (_, i) => iso(start(i) + (20 + (i % 40)) * 60000)) },
      { name: "departure_time", data: Array.from({ length: n }, (_, i) => iso(start(i) + (120 + ((i * 13) % 300)) * 60000)) },
    ];
    const buffer = Buffer.from(parquetWriteBuffer({ columnData }));
    await page.goto("./#/workspace");
    await page.getByTestId("ws-workflow-choice").getByText("Emergency department flow").click();
    await page.getByTestId("ws-file-input").setInputFiles({ name: "extract.parquet", mimeType: "application/octet-stream", buffer });
    await expect(page.getByTestId("ws-rows")).toHaveText(String(n), { timeout: 30_000 });
    await page.getByTestId("ws-to-mapping").click();
    await page.getByTestId("ws-confirm-mapping").click();
    await page.getByTestId("ws-build").click({ timeout: 30_000 });
    await expect(page.getByTestId("exec-summary")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("exec-scope")).toContainText(`${n} eligible encounters`);
    expect(errors).toEqual([]);
  });
});

test.describe("Ask H-Analyze interpretation intents", () => {
  test("public: what does this chart mean, and what should leadership investigate", async ({ page }) => {
    await page.goto("./#/ask");
    const input = page.getByLabel("Ask a question about the governed metrics");
    const ask = async (q: string) => {
      const before = await page.getByTestId("ask-answer").count();
      await input.fill(q);
      await input.press("Enter");
      await expect(page.getByTestId("ask-answer")).toHaveCount(before + 1);
      return page.getByTestId("ask-answer").last();
    };
    let a = await ask("What does this chart mean?");
    await expect(a).toContainText("Which chart?");
    await ask("Which acuity group has the longest ED LOS?");
    a = await ask("What does this chart mean?");
    await expect(a).toHaveAttribute("data-intent", "interpret_chart");
    await expect(a.getByTestId("ask-headline")).toContainText("ESI 3");
    a = await ask("What should leadership investigate?");
    await expect(a).toHaveAttribute("data-intent", "interpret_leadership");
    await noForbiddenWords(a);
    await noHorizontalScroll(page);
  });
});
