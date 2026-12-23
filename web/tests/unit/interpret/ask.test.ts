// @vitest-environment node
// Ask H-Analyze interpretation intents (ADR-012, Parts 40–41): both contexts answer with the
// interpretation engine's own statements, numbers trace to evidence, no forbidden words.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AskEngine } from "../../../src/ask/engine";
import { StaticSnapshotProvider } from "../../../src/data/provider";
import type { ProductPage } from "../../../src/data/types";
import { interpretIntent } from "../../../src/interpret/ask";
import { publishedContext } from "../../../src/interpret/context";
import { interpretVisual } from "../../../src/interpret/engine";
import { forbiddenWord } from "../../../src/interpret/language";
import { executiveSummary } from "../../../src/interpret/summary";
import { normalize } from "../../../src/ask/normalize";
import { buildDashboard, stageResult } from "../../../src/workspace/dashboard";
import type { WorkspaceAnalytics } from "../../../src/workspace/analytics";
import { WorkspaceAskEngine } from "../../../src/workspace/ask";
import { hasAskSnapshot } from "../askFixtures";
import { pipeline, sample } from "../workspace/helpers";
import { NodeEngine } from "../workspace/nodeEngine";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("interpretation intent recognition", () => {
  it.each([
    ["Interpret this analysis", "interpret"],
    ["Summarize my analysis", "interpret"],
    ["What does this chart mean?", "chart"],
    ["What should I pay attention to?", "attention"],
    ["What is the most important finding?", "important"],
    ["What should leadership investigate?", "leadership"],
    ["What does H-Analyze do with bad rows?", null],
    ["What does the pipeline look like?", null],
    ["What is the median turnaround time?", null],
    ["What is the main bottleneck?", null],
  ])("%s -> %s", (q, want) => {
    expect(interpretIntent(normalize(q))).toBe(want);
  });
});

describe("workspace Ask uses the Executive Summary's rules", () => {
  let db: NodeEngine;
  let analytics: WorkspaceAnalytics;
  let ask: WorkspaceAskEngine;
  beforeAll(async () => {
    db = await NodeEngine.create();
    const p = await pipeline(db, sample("ed_encounter_sample.csv"), "ed", (m) => (m.targets.arrival_time__departure_time = 240));
    analytics = p.analytics;
    ask = new WorkspaceAskEngine(analytics, { mapping: [], sourceLabel: "synthetic ED sample (CSV)" });
  });
  afterAll(async () => {
    await db.dispose();
  });

  it("the most important finding is the first finding after the headline", async () => {
    const sum = await executiveSummary(analytics, analytics.model.primary.key, null);
    const a = await ask.ask("What is the most important finding?");
    const want = sum.findings.find((f) => f.kind !== "primary") ?? sum.findings[0];
    expect(a.intentKey).toBe("ws_interpret_important");
    expect(a.headline).toBe(want.statement.text);
    expect(a.points[0]).toBe(`Consideration: ${want.consideration.text}`);
    expect(a.evidence.length).toBeGreaterThan(0);
    for (const e of a.evidence) expect(a.headline + a.points.join(" ")).toContain(e.display);
  });

  it("interpret, attention and leadership answers repeat the summary's statements and considerations", async () => {
    const sum = await executiveSummary(analytics, analytics.model.primary.key, null);
    const i = await ask.ask("Interpret this analysis");
    expect(i.points.slice(0, sum.findings.length)).toEqual(sum.findings.map((f) => `${f.heading}: ${f.statement.text}`));
    const at = await ask.ask("What should I pay attention to?");
    expect(at.points).toEqual(sum.findings.filter((f) => f.kind !== "primary").map((f) => `${f.heading}: ${f.statement.text}`));
    const l = await ask.ask("What should leadership investigate?");
    expect(l.points.length).toBeGreaterThan(0);
    for (const p of l.points) expect(sum.findings.map((f) => f.consideration.text)).toContain(p);
    for (const a of [i, at, l]) {
      expect(forbiddenWord([a.headline, ...a.points, a.interpretation ?? ""].join(" "))).toBeNull();
      expect([a.headline, ...a.points].join(" ")).not.toMatch(/hire|staffing increase|should treat/i);
    }
  });

  it("the bottleneck answer uses the stage chart's interpretation", async () => {
    const st = analytics.model.stages!;
    const want = interpretVisual(
      { key: "stages", title: "", visual: "stage_bar", question: "", why: "", note: null, result: stageResult(st, analytics.model.primary.key) },
      { tier: "workspace", targetName: "user-provided target", unitPlural: "encounters", reliability: null, totals: null },
    )!;
    const a = await ask.ask("What is the main bottleneck?");
    expect(a.intentKey).toBe("ws_bottleneck");
    expect(a.headline).toBe(want.finding.text);
  });
});

describe.skipIf(!hasAskSnapshot)("public Ask uses the chart interpretations", () => {
  const dataDir = resolve(process.cwd(), "public/data");
  const provider = new StaticSnapshotProvider("", (url) => Promise.resolve(new Response(readFileSync(resolve(dataDir, url)), { status: 200 })));

  it("asks for a chart first, then interprets the previous answer's chart", async () => {
    const engine = new AskEngine(provider);
    const first = await engine.ask("What does this chart mean?");
    expect(first.kind).toBe("clarify");
    const a = await engine.ask("How does ED length of stay differ by acuity?");
    const chart = a.dashboard ?? a.chart;
    expect(chart).not.toBeNull();
    const b = await engine.ask("What does this chart mean?");
    const page = JSON.parse(readFileSync(resolve(dataDir, `products/${chart!.product}.json`), "utf-8")) as ProductPage;
    const v = page.visuals.find((x) => x.key === chart!.visual)!;
    const want = interpretVisual(v, publishedContext(page, v));
    expect(b.intentKey).toBe("interpret_chart");
    expect(b.headline).toBe(want!.finding.text);
    expect(b.evidence.length).toBeGreaterThan(0);
  });

  it("leadership and attention answers come from the Executive Overview charts", async () => {
    const engine = new AskEngine(provider);
    const l = await engine.ask("What should leadership investigate?");
    const at = await engine.ask("What should I pay attention to?");
    const imp = await engine.ask("What is the most important finding?");
    for (const a of [l, at, imp]) {
      expect(a.kind).toBe("answer");
      expect(a.points.length + (a.headline ? 1 : 0)).toBeGreaterThan(0);
      expect(forbiddenWord([a.headline, ...a.points].join(" "))).toBeNull();
      expect(a.limitations.join(" ")).toMatch(/public MIMIC-IV demo sample/);
    }
  });
});

describe("a filter whose group has no eligible records (found by the stress vectors)", () => {
  let db: NodeEngine;
  let analytics: WorkspaceAnalytics;
  // BMP rows all have a result before collection: BMP is a real category with 0 eligible records.
  const rows = ["specimen_id,test,priority,collection_time,result_time"];
  for (let i = 0; i < 40; i++) rows.push(`S${i},CBC,${i % 2 ? "STAT" : "ROUTINE"},2026-03-02 08:00:00,2026-03-02 ${String(9 + (i % 10)).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}:00`);
  for (let i = 0; i < 5; i++) rows.push(`B${i},BMP,ROUTINE,2026-03-02 10:00:00,2026-03-02 09:00:00`);
  beforeAll(async () => {
    db = await NodeEngine.create();
    analytics = (await pipeline(db, rows.join("\n") + "\n", "lab")).analytics;
  });
  afterAll(async () => {
    await db.dispose();
  });

  it("states a count of 0, and the dashboard, summary and Ask still answer", async () => {
    const metric = analytics.model.primary.key;
    const filter = { dimension: "test", value: "BMP" };
    const total = (await analytics.query(metric, null, filter, { stats: ["workflow_count", "tat_median_minutes"] })).rows[0];
    expect(total.values.workflow_count).toMatchObject({ value: 0, display: "0" });
    expect(total.values.tat_median_minutes.value).toBeNull();
    await expect(buildDashboard(analytics, metric, filter)).resolves.toBeTruthy();
    const sum = await executiveSummary(analytics, metric, filter);
    for (const f of sum.findings) expect(forbiddenWord(f.statement.text)).toBeNull();
    expect(sum.scope.text).toContain("0 eligible");
    const a = await new WorkspaceAskEngine(analytics, { mapping: [], sourceLabel: "test file" }).ask("What is the most important finding for BMP?");
    expect(a.kind).toBe("answer");
    expect(a.headline).not.toMatch(/NaN|undefined|null/);
  });
});
