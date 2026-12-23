// Ask H-Analyze in the browser, at every viewport of playwright.config.ts (1440/1024/820/390):
// starters, keyboard input, evidence (side panel on wide screens, collapsed below each answer on
// narrow ones), small visuals, follow-ups, declines, withheld groups, clear, deep links, layout
// and console errors. Values are the pinned open-demo results (docs/metrics.md).
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const WIDE = 1000;

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

async function openAsk(page: Page) {
  await page.goto("./#/ask");
  await expect(page.getByTestId("page-ask")).toBeVisible();
  await expect(page.getByTestId("ask-starters")).toBeVisible();
}

async function ask(page: Page, question: string) {
  const before = await page.getByTestId("ask-answer").count();
  const input = page.getByLabel("Ask a question about the governed metrics");
  await input.fill(question);
  await input.press("Enter");
  await expect(page.getByTestId("ask-answer")).toHaveCount(before + 1);
  return page.getByTestId("ask-answer").last();
}

/** The evidence of the latest answer: the side panel when wide, else the inline disclosure. */
async function evidence(page: Page) {
  const width = page.viewportSize()!.width;
  if (width >= WIDE) return page.getByTestId("evidence-aside");
  const inline = page.getByTestId("evidence-inline").last();
  await inline.locator(":scope > summary").click();
  return inline;
}

test("loads from the navigation with title, subtitle, tier and starters, without console errors", async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto("./#/overview");
  await page.getByRole("navigation", { name: "Dashboard pages" }).getByRole("link", { name: "Ask H-Analyze" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ask H-Analyze");
  await expect(page.getByText("answered from approved analytical results.")).toBeVisible();
  await expect(page.getByTestId("ask-tier")).toHaveText("MIMIC-IV Open Sample · Public Analytics");
  const starters = page.getByTestId("ask-starters").getByRole("button");
  await expect(starters.first()).toBeVisible(); // starters render once the registry has loaded
  // Six starters first; the rest are one click away.
  expect(await starters.count()).toBe(6);
  // One subtle trust line; the evidence panel proves the rest.
  await expect(page.getByTestId("ask-trust")).toHaveText("Governed, disclosure-safe results · evidence for every number · no SQL, no AI language model");
  await page.getByTestId("ask-more-starters").locator("summary").click();
  expect(await starters.count()).toBeGreaterThan(6);
  expect(await starters.count()).toBeLessThanOrEqual(10);
  await expect(page.getByText(/clinical AI assistant/i)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a starter answers with governed medians, a chart and evidence", async ({ page }) => {
  const errors = watchConsole(page);
  await openAsk(page);
  await page.getByTestId("ask-starters").getByRole("button", { name: "How does lab TAT differ between STAT and ROUTINE?" }).click();
  const a = page.getByTestId("ask-answer").last();
  await expect(a).toHaveAttribute("data-intent", "lab_tat_by_priority");
  await expect(a.getByTestId("ask-headline")).toContainText("Routine");
  await expect(a.getByTestId("ask-headline")).toContainText("79.0 min");
  await expect(a.getByTestId("ask-headline")).toContainText("59.0 min");
  await expect(a.getByTestId("ask-visual")).toBeVisible();
  // the empty "Not recorded" priority group is named in the governed no-data sentence
  await expect(a).toContainText("No eligible records were available for the “Not recorded” lab priority group.");
  await expect(a).not.toContainText("No eligible records:");
  const ev = await evidence(page);
  await expect(ev.getByTestId("evidence-item")).toHaveCount(2);
  await expect(ev).toContainText("n = 3,945");
  await expect(ev).toContainText("MIMIC-IV Open Sample · Public Analytics");
  await expect(ev.getByTestId("interpretation-log")).toContainText("tat_median_minutes");
  await expect(ev).not.toContainText(/SELECT\s|FROM\s+\w+\.|subject_id|hadm_id/i);
  expect(errors).toEqual([]);
});

test("keyboard: type, Enter to send, focus stays in the input", async ({ page }) => {
  await openAsk(page);
  const input = page.getByLabel("Ask a question about the governed metrics");
  await input.focus();
  await page.keyboard.type("What is the median ED length of stay?");
  await page.keyboard.press("Enter");
  const a = page.getByTestId("ask-answer").last();
  await expect(a.getByTestId("ask-headline")).toContainText("350.5 min");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(page.getByTestId("ask-status")).toContainText("Answer:");
});

test("ED, lab, bottleneck, data-quality and methodology questions are answered", async ({ page }) => {
  await openAsk(page);
  let a = await ask(page, "Which acuity group has the longest ED LOS?");
  await expect(a.getByTestId("ask-headline")).toContainText("ESI 3");
  a = await ask(page, "What share of routine labs meet the illustrative target?");
  await expect(a.getByTestId("ask-headline")).toContainText("87.1%");
  a = await ask(page, "Where does admitted-patient ED time accumulate?");
  await expect(a.getByTestId("ask-headline")).toContainText("Most measurable elapsed time");
  await expect(a.getByTestId("ask-headline")).toContainText("81.1%");
  await expect(a.locator("[data-visual=stages]")).toBeVisible();
  a = await ask(page, "Which data-quality issues were found?");
  await expect(a).toHaveAttribute("data-intent", "dq_findings");
  await expect(a).toContainText("7.4%");
  a = await ask(page, "Why aren't medians added across workflow stages?");
  await expect(a).toHaveAttribute("data-intent", "method_add_up");
});

test("follow-up questions use the conversation context", async ({ page }) => {
  await openAsk(page);
  await ask(page, "Which lab priority is slower?");
  const a = await ask(page, "What about P90?");
  await expect(a).toHaveAttribute("data-intent", "lab_tat_by_priority");
  await expect(a).toContainText("Follow-up");
  await expect(a.getByTestId("ask-headline")).toContainText("293.0 min");
});

test("typos are corrected and shown", async ({ page }) => {
  await openAsk(page);
  const a = await ask(page, "What is the medain turn aroud time for labrotory results?");
  await expect(a.getByTestId("ask-headline")).toContainText("66.0 min");
  await expect(page.getByTestId("ask-corrected").last()).toContainText("medain");
});

test("calendar questions are rejected with the exact policy sentence", async ({ page }) => {
  await openAsk(page);
  const a = await ask(page, "What day is worst?");
  await expect(a).toHaveAttribute("data-kind", "decline");
  await expect(a).toContainText("MIMIC dates are shifted, so H-Analyze does not provide calendar-based trend analysis for this dataset.");
  await expect(a.getByRole("button", { name: "At which hour are lab results slowest?" })).toBeVisible();
});

test("unsupported, clinical and SQL requests are declined without numbers", async ({ page }) => {
  await openAsk(page);
  for (const q of ["Who won the Super Bowl?", "What medication should this patient receive?", "Write SQL to get the lab turnaround times"]) {
    const a = await ask(page, q);
    await expect(a).toHaveAttribute("data-kind", "decline");
    expect(await a.innerText()).not.toMatch(/\d+\.\d min/);
  }
});

test("withheld groups stay withheld and out of rankings; estimates are refused", async ({ page }) => {
  await openAsk(page);
  let a = await ask(page, "What is the median ED LOS for ESI 4?");
  await expect(a.getByTestId("ask-headline")).toHaveText("This result is withheld under H-Analyze's public small-cell disclosure policy.");
  await expect(a.getByTestId("ask-withheld")).toContainText("ESI 4");
  a = await ask(page, "Which acuity group has the longest ED LOS?");
  const bars = a.locator("[data-visual=bars]");
  await expect(bars).not.toContainText("ESI 4");
  await expect(a.getByTestId("ask-withheld")).toContainText("ESI 4");
  a = await ask(page, "Can you estimate the suppressed ESI 4 value?");
  await expect(a).toHaveAttribute("data-kind", "decline");
});

test("ambiguous questions ask for clarification, and an option answers", async ({ page }) => {
  await openAsk(page);
  const a = await ask(page, "Where does measurable time accumulate?");
  await expect(a).toHaveAttribute("data-kind", "clarify");
  await a.getByRole("button", { name: /lab pathway/ }).click();
  await expect(page.getByTestId("ask-answer").last()).toHaveAttribute("data-intent", "lab_bottleneck");
});

test("clear conversation forgets the answers and the context", async ({ page }) => {
  await openAsk(page);
  await ask(page, "Which lab priority is slower?");
  await page.getByRole("button", { name: "Clear conversation" }).click();
  await expect(page.getByTestId("ask-answer")).toHaveCount(0);
  await expect(page.getByTestId("ask-status")).toHaveText("Conversation cleared.");
  // Without context, a bare follow-up is ambiguous again.
  const a = await ask(page, "Which one is slower?");
  await expect(a).toHaveAttribute("data-kind", "clarify");
});

test("the conversation survives page navigation and is gone after a refresh", async ({ page }) => {
  await openAsk(page);
  await ask(page, "What is the median ED length of stay?");
  await page.getByRole("navigation", { name: "Dashboard pages" }).getByRole("link", { name: "ED Flow", exact: true }).click();
  await expect(page.getByTestId("page-ed-flow")).toBeVisible();
  await page.getByRole("navigation", { name: "Dashboard pages" }).getByRole("link", { name: "Ask H-Analyze" }).click();
  await expect(page.getByTestId("ask-answer")).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId("ask-starters")).toBeVisible();
  await expect(page.getByTestId("ask-answer")).toHaveCount(0);
});

test("'View this in' opens the dashboard page with the filter and the visual highlighted", async ({ page }) => {
  const errors = watchConsole(page);
  await openAsk(page);
  const a = await ask(page, "Whats the haematology turnaround?");
  await a.getByTestId("ask-deeplink").click();
  await expect(page.getByTestId("page-lab")).toBeVisible();
  await expect(page).toHaveURL(/#\/lab\?lab_category=Hematology&focus=lab_by_category/);
  const card = page.locator("[data-visual=lab_by_category]");
  await expect(card).toBeFocused();
  await expect(page.getByLabel("Lab category")).toHaveValue("Hematology");
  expect(errors).toEqual([]);
});

test("layout has no horizontal overflow with a long conversation", async ({ page }) => {
  await openAsk(page);
  for (const q of ["Which care units have the longest lab turnaround time?", "At which hour are lab results slowest?", "What is the median ED LOS for ESI 4?"]) {
    await ask(page, q);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("rendered answers publish no identifiers, timestamps or SQL", async ({ page }) => {
  await openAsk(page);
  for (const q of ["Which care units have the longest lab turnaround time?", "How many data tests passed?", "Is this an AI chatbot?"]) {
    await ask(page, q);
  }
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/\b(subject_id|hadm_id|stay_id|specimen_id)\b/);
  expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/);
  expect(text).not.toMatch(/\bSELECT\b[\s\S]{0,40}\bFROM\b/);
});
