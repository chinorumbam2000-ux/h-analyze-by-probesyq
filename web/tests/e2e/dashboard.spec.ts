import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const PAGES = [
  { slug: "overview", nav: "Executive Overview" },
  { slug: "ed-flow", nav: "ED Flow" },
  { slug: "lab", nav: "Laboratory Performance" },
  { slug: "bottlenecks", nav: "Workflow Bottlenecks" },
  { slug: "data-quality", nav: "Data Quality & Pipeline" },
];

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

async function open(page: Page, hash: string) {
  await page.goto(`./#/${hash}`);
  // Data Quality leads with its health, findings and pipeline panels; its charts sit under Technical detail.
  await expect(page.locator("[data-testid=visual-card], [data-testid=health-summary]").first()).toBeVisible();
}

test("every page loads with tier, navigation and charts, without console errors", async ({ page }) => {
  const errors = watchConsole(page);
  await open(page, "overview");
  await expect(page.getByRole("link", { name: /H-Analyze/ }).first()).toBeVisible();
  await expect(page.getByText("Healthcare Analytics Engineering & Decision Intelligence")).toBeVisible();
  for (const p of PAGES) {
    await page.getByRole("navigation", { name: "Dashboard pages" }).getByRole("link", { name: p.nav, exact: true }).click();
    await expect(page.getByTestId(`page-${p.slug}`)).toBeVisible();
    await expect(page.getByTestId("tier-badge")).toHaveText("MIMIC-IV Open Sample · Public Analytics");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(p.nav === "Data Quality & Pipeline" ? "Data Quality & Pipeline" : p.nav);
    if (p.slug !== "data-quality") {
      await expect(page.getByTestId("echart").first()).toBeVisible();
      await expect(page.locator("[data-testid=echart] svg").first()).toBeVisible();
    }
  }
  // Ask H-Analyze is a real navigation link (Phase 6); its behaviour is tested in ask.spec.ts.
  await expect(page.getByRole("navigation", { name: "Dashboard pages" }).getByRole("link", { name: "Ask H-Analyze" })).toHaveAttribute("href", "#/ask");
  expect(errors).toEqual([]);
});

test("pinned governed values render", async ({ page }) => {
  await open(page, "ed-flow");
  const los = page.locator("[data-visual=kpi_ed_los]");
  await expect(los).toContainText("350.5 min");
  await expect(los).toContainText("943.2 min");
  await open(page, "overview");
  const stages = page.locator("[data-visual=ed_stage_split]");
  await expect(stages).toContainText("81.1%");
  await expect(stages).toContainText("18.9%");
  await open(page, "lab?lab_priority=ROUTINE");
  await expect(page.locator("[data-visual=kpi_lab_first]")).toContainText("87.1%");
});

test("filters re-slice, highlight or explain, and reset", async ({ page }) => {
  await open(page, "lab");
  const kpi = page.locator("[data-visual=kpi_lab_first]");
  const before = await kpi.getByTestId("kpi-value").textContent();
  await page.getByTestId("filter-bar").getByLabel("Lab priority").selectOption("STAT");
  await expect(page).toHaveURL(/lab_priority=STAT/);
  await expect(kpi.getByTestId("mode-badge")).toHaveAttribute("data-mode", "sliced");
  await expect(kpi.getByTestId("kpi-value")).toHaveText("59.0 min");
  expect(before).not.toBe("59.0 min");
  // The box plot is the alternate view of the distribution card.
  const dist = page.locator("[data-card=lab_first_distribution]");
  await dist.getByTestId("view-toggle").getByRole("button", { name: "Box plot" }).click();
  await expect(page.locator("[data-visual=lab_first_box_by_priority] [data-testid=mode-badge]")).toHaveAttribute("data-mode", "highlight");
  // Switching dimension replaces the filter (one at a time).
  await page.getByTestId("filter-bar").getByLabel("Shift").selectOption("NIGHT");
  await expect(page.getByTestId("filter-bar").getByLabel("Lab priority")).toHaveValue("");
  await expect(page.getByTestId("filter-chip")).toHaveText(/Shift: Night/i);
  await page.getByRole("button", { name: "Clear filter" }).click();
  await expect(page.getByTestId("filter-chip")).toHaveCount(0);
  await expect(page.getByText("Tip: Select a chart category to filter compatible visuals.")).toBeVisible();
  await expect(kpi.getByTestId("kpi-value")).toHaveText(before!);
  // No calendar controls anywhere.
  await expect(page.getByLabel(/date|month|year|week/i)).toHaveCount(0);
});

test("ED filters say which views follow them", async ({ page }) => {
  await open(page, "ed-flow?acuity=ESI_2");
  await expect(page.locator("[data-visual=kpi_ed_los] [data-testid=mode-badge]")).toHaveAttribute("data-mode", "sliced");
  await expect(page.locator("[data-visual=ed_los_by_acuity] [data-testid=mode-badge]")).toHaveAttribute("data-mode", "highlight");
  await page.locator("[data-card=ed_los_by_group]").getByTestId("view-toggle").getByRole("button", { name: "Disposition" }).click();
  await expect(page.locator("[data-visual=ed_los_by_disposition] [data-testid=mode-badge]")).toHaveAttribute("data-mode", "fixed");
});

test("pages are composed in labelled sections, with alternate views and More detail", async ({ page }) => {
  await open(page, "overview");
  await expect(page.locator("[data-testid=visual-card]")).toHaveCount(8);
  // Executive hierarchy: KPI strip, key findings, then the performance drivers.
  const order = await page.evaluate(() =>
    ["[aria-label='Headline figures']", "[data-testid=key-findings]", "[data-visual=ed_los_by_acuity]"].map((sel) => document.querySelector(sel)!.getBoundingClientRect().top),
  );
  expect(order).toEqual([...order].sort((a, b) => a - b));
  await expect(page.getByRole("navigation", { name: "Explore next" })).toHaveCount(0);
  await expect(page.getByTestId("page-note")).toHaveCount(0);
  await open(page, "bottlenecks");
  const ed = page.locator("[data-card=ed_pathway]");
  await expect(ed).toContainText("Complete paths: 149");
  await ed.getByRole("button", { name: "Total" }).click();
  await expect(ed).toHaveAttribute("data-visual", "ed_stage_total");
  await expect(ed).toContainText("Complete paths: 149");
  await expect(page.getByTestId("page-note")).toHaveText(["Stage means are additive; medians are not."]);
  await open(page, "lab");
  const more = page.getByTestId("more-detail");
  await expect(page.locator("[data-visual=lab_specimen_context]")).toHaveCount(0);
  await more.locator("summary").click();
  await expect(page.locator("[data-visual=lab_specimen_context]")).toBeVisible();
});

test("deep links open the view, or the retained card, they name", async ({ page }) => {
  await page.goto("./#/lab?focus=lab_first_box_by_priority");
  await expect(page.locator("[data-visual=lab_first_box_by_priority]")).toBeFocused();
  await page.goto("./#/ed-flow?focus=ed_coverage");
  await expect(page.locator("[data-visual=ed_coverage]")).toBeFocused();
  await page.goto("./#/bottlenecks?focus=complete_paths");
  await expect(page.locator("[data-visual=ed_stage_mean]")).toBeFocused();
  await page.goto("./#/data-quality?focus=kpi_tests");
  await expect(page.getByTestId("health-summary")).toBeFocused();
});

test("clicking a chart category cross-filters the page", async ({ page, isMobile }) => {
  test.skip(isMobile, "pointer cross-filter checked on desktop; the filter bar covers touch");
  await open(page, "lab");
  // First bar of the first series is STAT (categorical colour 1 from the registry tokens).
  const bar = page.locator('[data-visual=lab_first_last_by_priority] [data-testid=echart] svg path[fill="#257de0"]').first();
  await expect(bar).toBeVisible();
  await bar.click({ force: true });
  await expect(page).toHaveURL(/lab_priority=STAT/);
  await expect(page.getByTestId("filter-bar").getByLabel("Lab priority")).toHaveValue("STAT");
});

test("tooltips show category, value, n, status and a reading note", async ({ page, isMobile }) => {
  test.skip(isMobile, "hover tooltips are desktop; the table view is the touch alternative");
  await open(page, "overview");
  const bar = page.locator('[data-visual=ed_los_by_acuity] [data-testid=echart] svg path[fill="#257de0"]').first();
  await expect(bar).toBeVisible();
  await bar.hover({ force: true });
  const tip = page.locator("[data-visual=ed_los_by_acuity]").getByText("n = 18").locator("..");
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("ESI 1");
  await expect(tip).toContainText("Median TAT");
  await expect(tip).toContainText("Within target");
  await expect(tip).toContainText("eligible workflows");
});

test("chart table views and dialogs are keyboard reachable", async ({ page }) => {
  await open(page, "overview");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  const card = page.locator("[data-visual=ed_los_by_acuity]");
  const menu = card.getByRole("button", { name: "More options: ED length of stay by acuity" });
  await menu.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "View data" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(card.getByRole("table")).toContainText("Suppressed");
  await page.getByRole("button", { name: "About & technical proof" }).click();
  const dialog = page.getByRole("dialog");
  await expect(page.getByRole("tab", { name: "Methodology & data" })).toHaveAttribute("aria-selected", "true");
  await expect(dialog).toContainText("illustrative target");
  await expect(dialog).toContainText("MIMIC-IV Clinical Database Demo");
  await expect(dialog).toContainText("not a clinical system");
  await page.getByRole("tab", { name: "Methodology & data" }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Technical proof" })).toBeFocused();
  const proof = page.getByTestId("proof-list");
  await expect(proof).toContainText("models");
  await expect(proof).toContainText("passed");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("data quality page shows lineage and the three findings", async ({ page }) => {
  await open(page, "data-quality");
  const lineage = page.getByTestId("pipeline-lineage");
  for (const s of ["MIMIC-IV Open Sample", "Source Acquisition", "DuckDB Raw", "dbt Staging", "Intermediate Models", "Facts / Dimensions", "Governed Metrics", "Dashboard Data Products"]) {
    await expect(lineage).toContainText(s);
  }
  const findings = page.getByTestId("findings");
  await expect(findings.locator(".finding")).toHaveCount(3);
  await expect(findings).toContainText("12.8%");
  await expect(findings).toContainText("7.4%");
  await expect(findings).toContainText("1 of 150");
});

test("layout has no horizontal overflow", async ({ page }) => {
  for (const p of PAGES) {
    await open(page, p.slug);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, p.slug).toBeLessThanOrEqual(1);
  }
});

test("rendered pages publish no identifiers, timestamps or small numbers in withheld cells", async ({ page }) => {
  for (const p of PAGES) {
    await open(page, p.slug);
    const text = await page.locator("body").innerText();
    expect(text, p.slug).not.toMatch(/\b2[12]\d{2}-\d{2}-\d{2}\b/); // shifted MIMIC dates
    expect(text, p.slug).not.toMatch(/\b(subject_id|stay_id|hadm_id|specimen_id|labevent_id)\b/);
    expect(text, p.slug).not.toMatch(/\b[1-3]\d{7}\b/); // 8-digit MIMIC-style identifiers
    expect(text, p.slug).not.toContain("<11");
  }
});
