// @vitest-environment node
// Executive interpretation (ADR-012, Parts 46–49): exact wording per category, edge cases,
// contradiction checks, evidence tracing and the published snapshot's visuals.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Cell, MetricMeta, ProductPage, Result, Row, Visual } from "../../../src/data/types";
import { publishedContext } from "../../../src/interpret/context";
import type { InterpretContext } from "../../../src/interpret/engine";
import { interpretVisual, statements } from "../../../src/interpret/engine";
import { forbiddenWord } from "../../../src/interpret/language";
import { assessReliability } from "../../../src/interpret/reliability";
import { cellFor, metaFor } from "../../../src/workspace/analytics";
import { contradictions, traceInterpretation } from "./trace";

const strong = assessReliability({ eligible_n: 500, exclusion_rate: 0.02, missing_timestamp_rate: 0, duplicate_rate: 0, chronology_invalid_rate: 0, unresolved_mapping: 0 }, "tests");
const limited = assessReliability({ eligible_n: 500, exclusion_rate: 0.4, missing_timestamp_rate: 0, duplicate_rate: 0, chronology_invalid_rate: 0, unresolved_mapping: 0 }, "tests");

function totalsRow(median: number, p90: number, n: number, within?: number): Row {
  const values: Record<string, Cell> = {
    tat_median_minutes: cellFor("tat_median_minutes", median, n),
    tat_p90_minutes: cellFor("tat_p90_minutes", p90, n),
    workflow_count: cellFor("workflow_count", n, n),
  };
  if (within !== undefined) values.within_target_share = cellFor("within_target_share", within, n);
  return { dimensions: {}, values, target: { tat_median_minutes: { target_code: "user_target", threshold: 60, status: median <= 60 ? "within_target" : "outside_target", status_label: null, gap: median - 60 } } };
}

function ctx(over: Partial<InterpretContext> = {}): InterpretContext {
  const row = totalsRow(45, 150, 400, 0.8);
  return { tier: "workspace", targetName: "user-provided target", unitPlural: "tests", reliability: strong, totals: { row, queryId: "q_total", metrics: [metaFor("tat_median_minutes"), metaFor("tat_p90_minutes"), metaFor("within_target_share")] }, ...over };
}

function groupResult(dim: string, groups: [string, number | null, number][], stat: "tat_median_minutes" | "tat_mean_minutes" = "tat_median_minutes", target = false): Result {
  return {
    query_id: `q_${dim}`,
    request: { metrics: [stat, "workflow_count"], dimensions: [dim] },
    metrics: [metaFor(stat), metaFor("workflow_count")],
    definition: { kind: "tat_definition", code: "m", display_name: "Collection to result" },
    dimensions: [{ key: dim, label: dim === "priority" ? "Priority" : "Department" }],
    filters_applied: [],
    rows: groups.map(([g, v, n]) => ({
      dimensions: { [dim]: { value: g, label: g === "__none__" ? "Not recorded" : g } },
      values: { [stat]: cellFor(stat, v, n), workflow_count: cellFor("workflow_count", n, n) },
      ...(target ? { target: { [stat]: { target_code: "t", threshold: 60, status: v !== null && v <= 60 ? "within_target" : "outside_target", status_label: null } } } : {}),
    })),
    totals: null,
    truncated: false,
  };
}

const vis = (key: string, kind: string, result: Result): Visual => ({ key, title: key, visual: kind, question: "", why: "", note: null, result });

function stageResult(stages: [string, number, number][], paths: number): Result {
  const share: MetricMeta = { ...metaFor("within_target_share"), key: "stage_share_of_path_time", display_name: "Share of path time", unit: "share" };
  return {
    query_id: "q_stages",
    request: { metrics: ["stage_mean_minutes", "stage_share_of_path_time", "complete_path_volume"], dimensions: ["stage"] },
    metrics: [{ ...metaFor("tat_mean_minutes"), key: "stage_mean_minutes" }, share],
    definition: null,
    dimensions: [{ key: "stage", label: "Stage" }],
    filters_applied: [],
    rows: stages.map(([s, sh, mean], i) => ({
      dimensions: { stage: { value: s, label: s } },
      values: {
        stage_share_of_path_time: { value: sh, n: paths, status: "ok", display: `${(sh * 100).toFixed(1)}%` },
        stage_mean_minutes: cellFor("tat_mean_minutes", mean, paths),
        ...(i === 0 ? { complete_path_volume: { value: paths, n: paths, status: "ok", display: String(paths) } } : {}),
      },
    })),
    totals: null,
    truncated: false,
  };
}

const clean = (i: ReturnType<typeof interpretVisual>, extra: Result[] = []) => {
  expect(i).not.toBeNull();
  expect(traceInterpretation(i!, [...extra, ...(i ? [] : [])])).toEqual([]);
};

describe("comparison wording (language snapshots)", () => {
  const r = groupResult("priority", [["STAT", 30, 120], ["ROUTINE", 90, 300], ["URGENT", 50, 40]]);
  const i = interpretVisual(vis("by_priority", "column", r), ctx())!;

  it("names the highest and lowest groups with n and the largest observed difference", () => {
    expect(i.kind).toBe("comparison");
    expect(i.finding.text).toBe("ROUTINE has the highest median Collection to result: 90.0 min (n = 300), compared with 30.0 min for STAT (n = 120), the lowest of 3 groups. The largest observed difference is 60.0 min (200.0% higher).");
    expect(i.operational_meaning!.text).toBe("Half of ROUTINE tests took longer than 90.0 min; for STAT, half took longer than 30.0 min.");
    expect(i.decision_consideration!.text).toBe("Investigate the workflow differences between ROUTINE and STAT, and check whether case mix or record completeness explains the gap.");
    expect(i.decision_category).toBe("investigate");
    expect(i.facts).toMatchObject({ direction: "higher", high: "ROUTINE", low: "STAT", second: "URGENT", eligible_groups: 3 });
    expect(traceInterpretation(i, [r])).toEqual([]);
  });

  it("states association, not cause, as a limitation", () => {
    expect(i.limitations.join(" ")).toMatch(/association, not a cause/);
  });

  it("ranking wording names the leader and the runner-up", () => {
    const k = interpretVisual(vis("rank_priority", "horizontal_bar", r), ctx())!;
    expect(k.kind).toBe("ranking");
    expect(k.finding.text).toMatch(/^ROUTINE has the highest median Collection to result: 90.0 min \(n = 300\), followed by URGENT at 50.0 min \(n = 40\)\./);
    expect(k.decision_category).toBe("review_workflow");
    expect(traceInterpretation(k, [r])).toEqual([]);
  });

  it("reports target status of each group when the result carries it", () => {
    const t = groupResult("priority", [["STAT", 30, 120], ["ROUTINE", 90, 300]], "tat_median_minutes", true);
    const k = interpretVisual(vis("by_priority", "column", t), ctx())!;
    expect(k.operational_meaning!.text).toMatch(/1 of 2 groups has a median within the user-provided target\./);
    expect(k.limitations.join(" ")).toMatch(/User-provided target: entered by you for this analysis; it is not a benchmark\./);
    expect(traceInterpretation(k, [t])).toEqual([]);
  });
});

describe("edge cases", () => {
  it("one group: no comparison is made", () => {
    const r = groupResult("priority", [["STAT", 30, 120]]);
    const i = interpretVisual(vis("by_priority", "column", r), ctx())!;
    expect(i.facts.direction).toBe("single");
    expect(i.finding.text).toBe("Only STAT meets the display minimum: median Collection to result 30.0 min (n = 120).");
    expect(i.finding.text).not.toMatch(/highest|difference/);
    expect(traceInterpretation(i, [r])).toEqual([]);
  });

  it("all groups below the display minimum: nothing is ranked", () => {
    const r = groupResult("priority", [["STAT", 30, 4], ["ROUTINE", 90, 6]]);
    const i = interpretVisual(vis("by_priority", "column", r), ctx())!;
    expect(i.facts).toMatchObject({ direction: "none", eligible_groups: 0, excluded_groups: 2 });
    expect(i.finding.text).toBe("No department group meets the display minimum for the median Collection to result.".replace("department", "priority"));
    expect(i.decision_category).toBe("validate");
    expect(statements(i).map((s) => s.text).join(" ")).not.toMatch(/30|90/);
  });

  it("small groups are counted but never named or quoted", () => {
    const r = groupResult("priority", [["STAT", 30, 120], ["ROUTINE", 90, 300], ["TIMED", 900, 3]]);
    const i = interpretVisual(vis("by_priority", "column", r), ctx())!;
    const text = statements(i).map((s) => s.text).join(" ");
    expect(text).not.toMatch(/TIMED|900/);
    expect(i.limitations[0]).toBe("1 group is withheld or below the display minimum and is not described.");
    expect(traceInterpretation(i, [r])).toEqual([]);
  });

  it("unspecified groups (not recorded, UNATTRIBUTED, UNKNOWN) are never ranked", () => {
    const r = groupResult("department", [["__none__", 500, 200], ["UNATTRIBUTED", 400, 200], ["UNKNOWN", 300, 200], ["ED", 30, 120], ["ICU", 40, 100]]);
    const i = interpretVisual(vis("by_department", "column", r), ctx())!;
    expect(i.facts).toMatchObject({ high: "ICU", low: "ED", eligible_groups: 2 });
    expect(i.finding.text).not.toMatch(/Not recorded|UNATTRIBUTED|UNKNOWN/);
  });

  it("identical medians are described as similar, with no difference claimed", () => {
    const r = groupResult("priority", [["STAT", 60, 120], ["ROUTINE", 60, 300]]);
    const i = interpretVisual(vis("by_priority", "column", r), ctx())!;
    expect(i.facts.direction).toBe("similar");
    expect(i.finding.text).toBe("The median Collection to result is similar across the 2 priority groups that meet the display minimum: from 60.0 min (STAT) to 60.0 min (ROUTINE).");
    expect(i.decision_category).toBe("monitor");
    expect(contradictions(i)).toEqual([]);
  });

  it("ties are broken by larger n, then by group value", () => {
    const r = groupResult("priority", [["B", 60, 50], ["A", 60, 50], ["C", 60, 80], ["D", 30, 50]]);
    const i = interpretVisual(vis("by_priority", "column", r), ctx())!;
    expect(i.facts).toMatchObject({ high: "C", second: "A", low: "D" });
  });

  it("a difference under 5% is similar", () => {
    const r = groupResult("priority", [["STAT", 100, 120], ["ROUTINE", 104, 300]]);
    expect(interpretVisual(vis("by_priority", "column", r), ctx())!.facts.direction).toBe("similar");
  });

  it("zero reference: no percentage difference is stated", () => {
    const r = groupResult("priority", [["STAT", 0, 120], ["ROUTINE", 20, 300]]);
    const i = interpretVisual(vis("by_priority", "column", r), ctx())!;
    expect(i.facts.percentage_difference).toBeNull();
    expect(i.finding.text).toMatch(/The largest observed difference is 20.0 min\.$/);
    expect(i.finding.text).not.toMatch(/%/);
    expect(traceInterpretation(i, [r])).toEqual([]);
  });

  it("P90 far above the median: the upper tail is described from the headline row", () => {
    const hist: Result = { ...groupResult("tat_band", [["0", 50, 50]]), query_id: "q_hist", request: { metrics: ["workflow_count"], dimensions: ["tat_band"] }, metrics: [metaFor("workflow_count")] };
    hist.rows = [0, 1, 2].map((b) => ({ dimensions: { tat_band: { value: String(b), label: `${b * 30}–${(b + 1) * 30} min` } }, values: { workflow_count: cellFor("workflow_count", [200, 120, 80][b], [200, 120, 80][b]) } }));
    const i = interpretVisual(vis("distribution", "histogram", hist), ctx())!;
    expect(i.kind).toBe("distribution");
    expect(i.finding.text).toBe("The upper tail extends substantially beyond the median: P90 is 150.0 min compared with a median of 45.0 min (3.3 times the median). The 0–30 min band holds the most tests (200).");
    expect(i.operational_meaning!.text).toBe("One in ten tests took longer than 150.0 min.");
    expect(i.facts.upper_tail).toBe(true);
    expect(traceInterpretation(i, [hist, { ...hist, query_id: "q_total", rows: [ctx().totals!.row], dimensions: [] }])).toEqual([]);
  });

  it("no upper tail below the ratio", () => {
    const hist: Result = { ...groupResult("tat_band", [["0", 50, 50]]), request: { metrics: ["workflow_count"], dimensions: ["tat_band"] }, metrics: [metaFor("workflow_count")] };
    hist.rows = [{ dimensions: { tat_band: { value: "0", label: "0–30 min" } }, values: { workflow_count: cellFor("workflow_count", 10, 10) } }];
    const c = ctx({ totals: { row: totalsRow(45, 80, 400), queryId: "q_total", metrics: [metaFor("tat_median_minutes"), metaFor("tat_p90_minutes")] } });
    const i = interpretVisual(vis("distribution", "histogram", hist), c)!;
    expect(i.facts.upper_tail).toBe(false);
    expect(i.finding.text).not.toMatch(/upper tail/);
  });

  it("no target: target-status charts and statements are not produced", () => {
    const r = groupResult("priority", [["STAT", 30, 120], ["ROUTINE", 90, 300]]);
    const i = interpretVisual(vis("by_priority", "column", r), ctx())!;
    expect(statements(i).map((s) => s.text).join(" ")).not.toMatch(/target/);
  });

  it("missing stages / too few complete paths: no stage is named", () => {
    const r = stageResult([["Collection to receipt", 0.3, 20], ["Receipt to result", 0.7, 50]], 12);
    const i = interpretVisual(vis("stages", "stage_bar", r), ctx())!;
    expect(i.facts.top_stage).toBeNull();
    expect(i.finding.text).toBe("Stage shares are shown for 12 complete paths; that is too few to name one stage as the largest (minimum 20).");
    expect(i.decision_category).toBe("validate");
    expect(traceInterpretation(i, [r])).toEqual([]);
  });

  it("bottleneck: largest share, the difference from the next stage, and no causal claim", () => {
    const r = stageResult([["Collection to receipt", 0.25, 20], ["Receipt to result", 0.75, 60]], 240);
    const i = interpretVisual(vis("stages", "stage_bar", r), ctx())!;
    expect(i.finding.text).toBe("Receipt to result accounts for the largest share of measured workflow time: 75.0% across 240 complete paths, 50.0 percentage points more than Collection to receipt (25.0%).");
    expect(i.decision_consideration!.text).toMatch(/shows where time is spent, not why/);
    expect(i.decision_category).toBe("review_resource_process_data");
    expect(traceInterpretation(i, [r])).toEqual([]);
  });

  it("limited data reliability turns the consideration into validation", () => {
    const r = groupResult("priority", [["STAT", 30, 120], ["ROUTINE", 90, 300]]);
    const i = interpretVisual(vis("by_priority", "column", r), ctx({ reliability: limited }))!;
    expect(i.decision_category).toBe("validate");
    expect(i.decision_consideration!.text).toBe("Validate the underlying data before using this result for decisions: data reliability is limited.");
    expect(i.data_reliability!.summary).toBe("Limited — 500 eligible tests, 40.0% excluded, no unresolved mapping issues.");
  });

  it("heatmap: only cells meeting the minimum are described", () => {
    const rows: Row[] = [
      ["STAT", "08", 25, 40],
      ["STAT", "09", 900, 3],
      ["ROUTINE", "08", 70, 30],
    ].map(([a, b, v, n]) => ({ dimensions: { priority: { value: a as string, label: a as string }, hour_of_day: { value: b as string, label: `${b}:00` } }, values: { tat_median_minutes: cellFor("tat_median_minutes", v as number, n as number) } }));
    const r: Result = { ...groupResult("priority", []), query_id: "q_heat", request: { metrics: ["tat_median_minutes"], dimensions: ["priority", "hour_of_day"] }, dimensions: [{ key: "priority", label: "Priority" }, { key: "hour_of_day", label: "Hour" }], rows };
    const i = interpretVisual(vis("heatmap", "heatmap", r), ctx())!;
    expect(i.kind).toBe("two_way");
    expect(i.finding.text).toBe("The highest displayable cell is ROUTINE · 08:00: 70.0 min (n = 30); the lowest is STAT · 08:00: 25.0 min (n = 40). 2 of 3 cells meet the minimum of 10 records.");
    expect(i.finding.text).not.toMatch(/900/);
    expect(traceInterpretation(i, [r])).toEqual([]);
  });

  it("scatter: describes groups without a correlation statistic or causal claim", () => {
    const r: Result = { ...groupResult("department", [["ED", 30, 400], ["ICU", 80, 120], ["WARD", 50, 60]]), request: { metrics: ["workflow_count", "tat_median_minutes"], dimensions: ["department"] } };
    const i = interpretVisual(vis("scatter", "scatter", r), ctx())!;
    expect(i.kind).toBe("scatter");
    expect(i.finding.text).toBe("The highest-volume group, ED (400), has a median of 30.0 min; the longest median is ICU (80.0 min, n = 120).");
    expect(statements(i).map((s) => s.text).join(" ")).not.toMatch(/correlat|causes|caused|because|leads to/i);
    expect(i.limitations.join(" ")).toMatch(/No correlation statistic is calculated/);
    expect(traceInterpretation(i, [r])).toEqual([]);
  });

  it("target charts give within, outside and the gap with provenance — never a benchmark", () => {
    const rows: Row[] = [
      ["STAT", "within_target", 100],
      ["STAT", "outside_target", 20],
      ["ROUTINE", "within_target", 200],
      ["ROUTINE", "outside_target", 100],
    ].map(([g, s, n]) => ({ dimensions: { priority: { value: g as string, label: g as string }, target_status: { value: s as string, label: s as string } }, values: { workflow_count: cellFor("workflow_count", n as number, n as number) } }));
    const r: Result = { ...groupResult("priority", []), query_id: "q_target", request: { metrics: ["workflow_count"], dimensions: ["priority", "target_status"] }, dimensions: [{ key: "priority", label: "Priority" }, { key: "target_status", label: "Target status" }], rows };
    const i = interpretVisual(vis("target_priority", "stacked_bar", r), ctx())!;
    expect(i.kind).toBe("target");
    expect(i.finding.text).toBe("80.0% of eligible tests are within the user-provided target of 60.0 min. The median is 15.0 min below the target. ROUTINE has the most tests outside the target: 100.");
    expect(i.operational_meaning!.text).toBe("20.0% of eligible tests exceeded the user-provided target.");
    expect(i.limitations.join(" ")).toMatch(/not a benchmark/);
    expect(statements(i).map((s) => s.text).join(" ")).not.toMatch(/benchmark|standard/);
    expect(traceInterpretation(i, [r, { ...r, query_id: "q_total", rows: [ctx().totals!.row], dimensions: [] }])).toEqual([]);
  });
});

describe("contradictions and language", () => {
  it("detects forbidden words on word boundaries only", () => {
    expect(forbiddenWord("This is significantly longer")).toBe("significantly");
    expect(forbiddenWord("delays because of staffing")).toBe("because");
    expect(forbiddenWord("an association, not a cause")).toBeNull();
    expect(forbiddenWord("Significance")).toBeNull();
  });

  it("flags a narrative whose words contradict its facts", () => {
    const r = groupResult("priority", [["STAT", 30, 120], ["ROUTINE", 90, 300]]);
    const i = interpretVisual(vis("by_priority", "column", r), ctx())!;
    expect(contradictions(i)).toEqual([]);
    const forged = { ...i, facts: { ...i.facts, direction: "similar" as const } };
    expect(contradictions(forged)).toHaveLength(1);
  });

  it("flags an untraced number in the text", () => {
    const r = groupResult("priority", [["STAT", 30, 120], ["ROUTINE", 90, 300]]);
    const i = interpretVisual(vis("by_priority", "column", r), ctx())!;
    const forged = { ...i, finding: { ...i.finding, text: `${i.finding.text} About 42 more.` } };
    expect(traceInterpretation(forged, [r]).join(" ")).toMatch(/untraced digits/);
  });
});

// ---------------------------------------------------------------- the published snapshot
const root = resolve(process.cwd(), "public/data");
const PRODUCTS = ["executive_overview", "lab_performance", "ed_flow", "workflow_bottlenecks", "data_quality"];
// The exported snapshot exists in the open-demo and Pages jobs, not in the data-free frontend job.
const has = PRODUCTS.every((p) => existsSync(resolve(root, `products/${p}.json`)));
// Read lazily: a skipped describe block is still collected.
const pages = has ? PRODUCTS.map((p) => JSON.parse(readFileSync(resolve(root, `products/${p}.json`), "utf-8")) as ProductPage) : [];

describe.skipIf(!has)("published visuals", () => {
  const all = pages.flatMap((page) => page.visuals.map((v) => ({ page, v })));

  it("every chart with a governed result has an interpretation whose numbers trace to the page", () => {
    let interpreted = 0;
    for (const { page, v } of all) {
      const i = interpretVisual(v, publishedContext(page, v));
      if (!i) continue;
      interpreted++;
      const results = [...(v.result ? [v.result] : []), ...(v.series ?? []).map((s) => s.result), ...page.visuals.filter((k) => k.visual === "kpi" && k.result).map((k) => k.result!)];
      const synthetic = v.series && !(v.series[0].result.request.dimensions ?? []).length ? [] : results;
      const problems = synthetic.length ? traceInterpretation(i, synthetic) : statements(i).flatMap((s) => (forbiddenWord(s.text) ? [s.text] : []));
      expect(problems, `${page.product}/${v.key}`).toEqual([]);
      expect(i.data_reliability === null || ["strong", "moderate", "limited"].includes(i.data_reliability.level)).toBe(true);
      expect(i.limitations.join(" ")).toMatch(/public MIMIC-IV demo sample/);
    }
    expect(interpreted).toBeGreaterThan(30);
  });

  it("assigns the expected kind and decision category to representative charts", () => {
    const pick = (product: string, key: string) => {
      const { page, v } = all.find((x) => x.page.product === product && x.v.key === key)!;
      const i = interpretVisual(v, publishedContext(page, v))!;
      return [i.kind, i.decision_category, i.limitation_category];
    };
    expect(pick("lab_performance", "lab_tests_ranked")[0]).toBe("ranking");
    expect(pick("lab_performance", "lab_first_histogram")[0]).toBe("distribution");
    expect(pick("lab_performance", "lab_first_box_by_priority")).toEqual(["variation", "investigate", "association_not_cause"]);
    expect(pick("lab_performance", "lab_target_status")[2]).toBe("target_provenance");
    expect(pick("workflow_bottlenecks", "ed_stage_mean")).toEqual(["bottleneck", "review_resource_process_data", "time_weighted"]);
    expect(pick("executive_overview", "lab_priority_hour_heatmap")[0]).toBe("two_way");
    expect(pick("executive_overview", "lab_care_unit_scatter")[2]).toBe("association_not_cause");
    expect(pick("data_quality", "funnel_ed_los")[0]).toBe("volume");
  });

  it("never names withheld or suppressed cells", () => {
    for (const { page, v } of all) {
      const i = interpretVisual(v, publishedContext(page, v));
      if (!i || !v.result) continue;
      const hidden = v.result.rows.filter((r) => Object.values(r.values).some((c) => c.status !== "ok" && c.status !== "no_data"));
      for (const n of statements(i).flatMap((s) => s.numbers)) {
        if (n.source.kind !== "cell" || n.source.group === null) continue;
        const row = v.result.rows.find((r) => v.result!.dimensions.map((d) => String(r.dimensions[d.key]?.value)).join("|") === (n.source as { group: string }).group);
        if (row && hidden.includes(row)) expect(row.values[n.source.metric.split(".")[0]]?.status, `${v.key} cites a withheld cell`).toBe("ok");
      }
    }
  });
});

// Silence the unused-helper lint in environments that strip tests.
void clean;
