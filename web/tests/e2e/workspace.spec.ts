// Healthcare Data Workspace in the browser, at every viewport of playwright.config.ts:
// synthetic sample paths, CSV and XLSX file selection, mapping (ambiguous timestamp), quality
// reconciliation, the generated dashboard, Ask H-Analyze "My data", Clear workspace, guards,
// and privacy: no request carries file contents, nothing is stored, a refresh forgets the file.
import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";
import * as XLSX from "xlsx";

const CANARY = "CANARYZQ7X";

interface NetLog {
  requests: Request[];
  leaks: string[];
}

/** Record every request; flag any that is not a same-origin GET or that carries the canary. */
function watchNetwork(page: Page, origin: string): NetLog {
  const log: NetLog = { requests: [], leaks: [] };
  page.on("request", (r) => {
    log.requests.push(r);
    const url = r.url();
    const body = r.postData() ?? "";
    if (url.startsWith("blob:") || url.startsWith("data:")) return;
    if (!url.startsWith(origin)) log.leaks.push(`external: ${r.method()} ${url}`);
    if (r.method() !== "GET" && r.method() !== "HEAD") log.leaks.push(`method: ${r.method()} ${url}`);
    if (url.includes(CANARY) || body.includes(CANARY)) log.leaks.push(`canary: ${url}`);
  });
  return log;
}

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

async function openWorkspace(page: Page) {
  await page.goto("./#/workspace");
  await expect(page.getByTestId("page-workspace")).toBeVisible();
}

async function noHorizontalScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(1);
}

async function stored(page: Page): Promise<{ local: number; session: number; idb: string[] }> {
  return page.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    idb: "databases" in indexedDB ? (await indexedDB.databases()).map((d) => d.name ?? "") : [],
  }));
}

function edCsv(rows: number): string {
  const lines = ["encounter_id,department,acuity,arrival_time,provider_time,departure_time"];
  for (let i = 0; i < rows; i++) {
    const start = Date.UTC(2026, 0, 5, i % 24, (i * 7) % 60);
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
    const dept = i % 3 === 0 ? CANARY : i % 3 === 1 ? "North" : "South";
    lines.push(`E${1000 + i},${dept},ESI ${1 + (i % 5)},${iso(start)},${iso(start + (20 + (i % 40)) * 60000)},${iso(start + (120 + ((i * 13) % 300)) * 60000)}`);
  }
  return lines.join("\n") + "\n";
}

test.describe("Healthcare Data Workspace", () => {
  test("is reachable from the header, and explains local processing", async ({ page }) => {
    const errors = watchConsole(page);
    await page.goto("./");
    // One route to the workspace: the header action (the Overview repeats no mode block).
    await expect(page.getByTestId("modes")).toHaveCount(0);
    await page.getByTestId("nav-workspace").click();
    await expect(page).toHaveURL(/#\/workspace$/);
    await expect(page.getByRole("heading", { level: 1, name: "Healthcare Data Workspace" })).toBeVisible();
    await expect(page.getByTestId("ws-privacy")).toContainText("Your selected file remains in this browser session. H-Analyze does not upload it to a server.");
    await expect(page.getByTestId("ws-phi-notice")).toContainText("Do not use identifiable patient information or protected health information");
    await expect(page.getByText("Your file is processed locally in this browser and is not uploaded by H-Analyze.").first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/HIPAA|PHI safe/i);
    await expect(page.getByTestId("ws-samples")).toContainText("Synthetic sample data");
    await noHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test("synthetic lab sample: profile, ambiguous timestamp, quality, dashboard, Ask, clear", async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const errors = watchConsole(page);
    const net = watchNetwork(page, new URL(baseURL!).origin);
    await openWorkspace(page);
    await page.getByRole("button", { name: "Try with synthetic lab data" }).click();
    await expect(page.getByTestId("ws-profile")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("ws-file-facts")).toContainText("Synthetic sample data");
    await expect(page.getByTestId("ws-rows")).toHaveText("565");
    // The synthetic MRN column is detected, hidden in the preview and excluded.
    await expect(page.getByTestId("ws-sensitive")).toContainText("mrn");
    await expect(page.getByTestId("ws-preview")).not.toContainText("MRN-");
    await noHorizontalScroll(page);

    await page.getByTestId("ws-to-mapping").click();
    await expect(page.getByTestId("ws-mapping")).toBeVisible();
    const amb = page.getByTestId("ws-ambiguous");
    await expect(amb).toHaveCount(1);
    await expect(amb).toContainText("What does this timestamp represent?");
    await expect(page.getByTestId("ws-confirm-mapping")).toBeDisabled();
    await amb.getByText("Result available", { exact: true }).click();
    await expect(page.getByTestId("ws-confirm-mapping")).toBeEnabled();
    await noHorizontalScroll(page);
    await page.getByTestId("ws-confirm-mapping").click();

    await expect(page.getByTestId("ws-quality")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("ws-reconcile")).toHaveText("565 source rows = 548 ready + 4 flagged + 13 excluded ✓");
    await expect(page.getByTestId("ws-reasons")).toContainText("is missing");
    await page.getByTestId("ws-build").click();

    await expect(page.getByTestId("ws-analysis")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("tier-badge")).toContainText("My Data · Local");
    await page.getByTestId("tier-badge").focus();
    await expect(page.getByTestId("tier-badge").getByRole("tooltip")).toHaveText("Processed in this browser; not uploaded.");
    await expect(page.getByTestId("ws-meta")).toHaveText("565 records · 552 analyzed · 4 flagged · 13 excluded");
    const kpis = page.getByTestId("ws-kpi");
    expect(await kpis.count()).toBeGreaterThanOrEqual(4);
    expect(await kpis.count()).toBeLessThanOrEqual(6);
    await expect(page.locator('[data-kpi="records"]')).toContainText("552");
    await expect(page.getByTestId("ws-analysis")).not.toContainText(/illustrative target/i);
    await noHorizontalScroll(page);

    // Steps can be revisited without losing the file.
    await page.getByTestId("ws-steps").getByRole("button", { name: /Mapping/ }).click();
    await expect(page.getByTestId("ws-mapping")).toBeVisible();
    await page.getByTestId("ws-steps").getByRole("button", { name: /Analysis/ }).click();
    await expect(page.getByTestId("ws-analysis")).toBeVisible();

    await page.getByTestId("ws-ask").click();
    await expect(page.getByTestId("page-ask")).toBeVisible();
    await expect(page.getByTestId("ask-tier")).toHaveText("Analysis: My uploaded data");
    const input = page.getByLabel("Ask a question about your analysis");
    await input.fill("What is the median turnaround time?");
    await input.press("Enter");
    const answer = page.getByTestId("ask-answer").last();
    await expect(answer).toHaveAttribute("data-kind", "answer");
    await expect(answer.getByTestId("ask-headline")).toContainText("min");
    await input.fill("Show me the MRN of the slowest specimen");
    await input.press("Enter");
    await expect(page.getByTestId("ask-answer").last()).toHaveAttribute("data-kind", "decline");
    // Public analytics stays separate.
    await page.getByTestId("ask-context").getByRole("button", { name: "Public analytics" }).click();
    await expect(page.getByTestId("ask-tier")).not.toHaveText("Analysis: My uploaded data");
    await expect(page.getByTestId("ask-answer")).toHaveCount(0);
    await page.getByTestId("ask-context").getByRole("button", { name: "My data" }).click();
    await expect(page.getByTestId("ask-answer")).toHaveCount(2);

    await page.getByTestId("nav-workspace").click();
    await page.getByTestId("ws-clear").click();
    await expect(page.getByTestId("ws-workflow-choice")).toBeVisible();
    await expect(page.getByTestId("ws-file-facts")).toHaveCount(0);
    await page.goto("./#/ask");
    await expect(page.getByTestId("page-ask")).toBeVisible();
    await expect(page.getByTestId("ask-context")).toHaveCount(0);

    expect(await stored(page)).toEqual({ local: 0, session: 0, idb: [] });
    expect(net.leaks).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("synthetic ED sample builds an analysis with month-first timestamps", async ({ page }) => {
    test.setTimeout(120_000);
    await openWorkspace(page);
    await page.getByRole("button", { name: "Try with synthetic ED data" }).click();
    await page.getByTestId("ws-to-mapping").click({ timeout: 30_000 });
    await expect(page.getByTestId("ws-ambiguous")).toHaveCount(0);
    await page.getByTestId("ws-calendar").getByText("Yes", { exact: true }).click();
    await page.getByTestId("ws-confirm-mapping").click();
    await expect(page.getByTestId("ws-reconcile")).toContainText("422 source rows", { timeout: 30_000 });
    await page.getByTestId("ws-build").click();
    await expect(page.getByTestId("ws-analysis")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("ws-kpis")).toContainText("Length of stay");
    // A filter recomputes the analysis locally.
    await page.getByTestId("ws-filter-value").selectOption({ index: 1 });
    await expect(page.getByTestId("mode-badge").first()).toBeVisible();
    await noHorizontalScroll(page);
  });

  test("a CSV file is analysed locally: its contents never leave the browser and are not stored", async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const errors = watchConsole(page);
    const net = watchNetwork(page, new URL(baseURL!).origin);
    await openWorkspace(page);
    await page.getByTestId("ws-workflow-choice").getByText("Emergency department flow").click();
    await page.getByTestId("ws-file-input").setInputFiles({ name: "my_ed_extract.csv", mimeType: "text/csv", buffer: Buffer.from(edCsv(240)) });
    await expect(page.getByTestId("ws-rows")).toHaveText("240", { timeout: 30_000 });
    await page.getByTestId("ws-to-mapping").click();
    await page.getByTestId("ws-confirm-mapping").click();
    await page.getByTestId("ws-build").click({ timeout: 30_000 });
    await expect(page.getByTestId("ws-analysis")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("ws-analysis")).toContainText(CANARY);
    expect(await stored(page)).toEqual({ local: 0, session: 0, idb: [] });
    // A refresh forgets the file.
    await page.reload();
    await expect(page.getByTestId("ws-workflow-choice")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(CANARY);
    expect(net.leaks).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("an XLSX workbook with several sheets: choose the worksheet", async ({ page }) => {
    test.setTimeout(120_000);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Notes"], ["Exported for evaluation"]]), "Read me");
    const rows = edCsv(60)
      .trim()
      .split("\n")
      .map((l) => l.split(","));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Encounters");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    await openWorkspace(page);
    await page.getByTestId("ws-workflow-choice").getByText("I'm not sure").click();
    await page.getByTestId("ws-file-input").setInputFiles({ name: "workbook.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
    await expect(page.getByTestId("ws-sheet")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("ws-sheet")).toHaveValue("Encounters");
    await expect(page.getByTestId("ws-rows")).toHaveText("60");
    await expect(page.getByTestId("ws-suggested")).toContainText("ED / encounter workflow");
  });

  test("unsupported and non-healthcare files are refused with guidance", async ({ page }) => {
    await openWorkspace(page);
    await page.getByTestId("ws-file-input").setInputFiles({ name: "report.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") });
    await expect(page.getByTestId("ws-error")).toContainText(/CSV, XLSX or Parquet/);
    const sales = "region,product,units,price\nNorth,Widget,4,9.5\nSouth,Gadget,7,3.25\nEast,Widget,1,9.5\n";
    await page.getByTestId("ws-file-input").setInputFiles({ name: "sales.csv", mimeType: "text/csv", buffer: Buffer.from(sales) });
    await expect(page.getByTestId("ws-guard")).toContainText("H-Analyze could not identify enough healthcare workflow fields to build a supported analysis.", { timeout: 30_000 });
  });
});
