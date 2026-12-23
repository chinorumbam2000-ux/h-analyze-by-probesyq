// The executive-presentation rule (docs/workspace.md "Executive presentation"): no two visible
// controls lead to the same experience without a reason, and chart cards carry one visible action
// ("Interpret") with everything else in their "•••" menu. These tests check the rule — duplicate
// destinations, duplicate triggers, per-card utility clutter — not cosmetic details.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const DASHBOARD = ["overview", "ed-flow", "lab", "bottlenecks", "data-quality"];

async function openPage(page: Page, slug: string) {
  await page.goto(`./#/${slug}`);
  await expect(page.locator("[data-testid=visual-card], [data-testid=health-summary]").first()).toBeVisible();
}

/** Visible in-app links (hash routes) in the header, page and footer, except the brand home link. */
async function routeLinks(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLAnchorElement>("header a[href^='#/'], main a[href^='#/'], footer a[href^='#/']")]
      .filter((a) => !a.classList.contains("brand-title") && a.getClientRects().length > 0)
      .map((a) => a.getAttribute("href")!),
  );
}

test.describe("No duplicate destinations", () => {
  for (const slug of DASHBOARD) {
    test(`${slug}: each in-app destination has one visible link, and one About trigger`, async ({ page }) => {
      await openPage(page, slug);
      const links = await routeLinks(page);
      const dupes = links.filter((h, i) => links.indexOf(h) !== i);
      expect(dupes, `duplicate destinations: ${dupes.join(", ")}`).toEqual([]);
      // One control opens About & technical proof; the footer is text and outbound links only.
      await expect(page.locator("button[aria-haspopup=dialog]:visible")).toHaveCount(1);
      await expect(page.locator("footer button")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Analyze Your Data" })).toHaveCount(1);
    });
  }

  test("the Overview has no mode block and no product explainer", async ({ page }) => {
    await openPage(page, "overview");
    await expect(page.getByText("Explore Public Analytics")).toHaveCount(0);
    await expect(page.getByTestId("modes")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("dbt/DuckDB pipeline");
  });
});

test.describe("Chart cards carry one visible action", () => {
  for (const slug of ["overview", "ed-flow", "lab", "bottlenecks"]) {
    test(`${slug}: no per-card Chart/Table toggle, Why-this-chart, filter instruction or verified badge`, async ({ page }) => {
      await openPage(page, slug);
      const main = page.locator("main");
      await expect(main.getByText("Why this chart")).toHaveCount(0);
      await expect(main.getByRole("button", { name: "Table", exact: true })).toHaveCount(0);
      await expect(main.getByRole("button", { name: "Chart", exact: true })).toHaveCount(0);
      await expect(main.getByText(/Click a (category|bar) to filter/)).toHaveCount(0);
      await expect(main.getByText("Calculation verified")).toHaveCount(0);
      // At most one Interpret action and one menu per card; at most one assurance indicator and one filter hint per page.
      for (const card of await page.getByTestId("visual-card").all()) {
        expect(await card.getByTestId("interpret-btn").count()).toBeLessThanOrEqual(1);
        expect(await card.getByTestId("card-menu").count()).toBeLessThanOrEqual(1);
      }
      expect(await page.getByTestId("assurance-indicator").count()).toBeLessThanOrEqual(1);
      expect(await main.getByText("Tip: Select a chart category to filter compatible visuals.").count()).toBeLessThanOrEqual(1);
    });
  }

  test("headline figures have no card menu or interpretation action", async ({ page }) => {
    await openPage(page, "overview");
    for (const kpi of ["kpi_ed_visits", "kpi_ed_los", "kpi_lab_volume", "kpi_lab_first"]) {
      await expect(page.locator(`[data-visual=${kpi}] [data-testid=card-menu]`)).toHaveCount(0);
      await expect(page.locator(`[data-visual=${kpi}] [data-testid=interpret-btn]`)).toHaveCount(0);
    }
  });

  test("ordinary charts show no filter badge until a filter is active", async ({ page }) => {
    await openPage(page, "lab");
    await expect(page.getByTestId("mode-badge")).toHaveCount(0);
    await page.getByTestId("filter-bar").getByLabel("Lab priority").selectOption("STAT");
    await expect(page.locator("[data-visual=kpi_lab_first] [data-testid=mode-badge]")).toHaveText(/Filtered/);
  });
});

test.describe("My Analysis", () => {
  test("one Export control, one Ask action, one local-processing indicator", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("./#/workspace");
    await page.getByRole("button", { name: "Try with synthetic lab data" }).click();
    await page.getByTestId("ws-to-mapping").click({ timeout: 30_000 });
    await page.getByTestId("ws-ambiguous").getByText("Result available", { exact: true }).click();
    await page.getByTestId("ws-confirm-mapping").click();
    await page.getByTestId("ws-build").click({ timeout: 30_000 });
    await expect(page.getByTestId("exec-summary")).toBeVisible({ timeout: 30_000 });

    const analysis = page.getByTestId("ws-analysis");
    await expect(analysis.getByRole("button", { name: /^Download/ })).toHaveCount(0);
    await expect(analysis.getByRole("button", { name: /^Print/ })).toHaveCount(0);
    await expect(analysis.getByRole("button", { name: /Ask H-Analyze/ })).toHaveCount(1);
    await expect(page.getByTestId("ws-ask")).toHaveText("Ask H-Analyze →");
    await expect(page.getByTestId("tier-badge")).toContainText("My Data · Local");
    await expect(analysis).not.toContainText(/computed locally|processed locally|My uploaded data/);
    // The file name stays out of the board view; it is in Analysis details.
    await expect(page.getByTestId("ws-meta")).toHaveText(/^\d[\d,]* records · \d[\d,]* analyzed · \d[\d,]* flagged · \d[\d,]* excluded$/);

    // Every export is still one click away, in one menu.
    await page.getByTestId("ws-export").click();
    await expect(page.getByRole("menuitem")).toHaveText(["Executive summary (print or PDF)", "Analysis summary (CSV)", "Analysis summary (JSON)", "Mapping configuration"]);
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Analysis summary (CSV)" }).click();
    expect((await download).suggestedFilename()).toMatch(/\.csv$/);
    await page.getByTestId("ws-export").click();
    await page.getByRole("menuitem", { name: "Executive summary (print or PDF)" }).click();
    await expect(page.getByTestId("exec-print-view")).toBeVisible();
  });
});

test("Ask H-Analyze has one trust line and no second workspace entry point", async ({ page }) => {
  await page.goto("./#/ask");
  await expect(page.getByTestId("ask-trust")).toHaveCount(1);
  await expect(page.locator("main").getByRole("link", { name: "Analyze Your Data" })).toHaveCount(0);
});
