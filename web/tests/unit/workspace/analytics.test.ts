// @vitest-environment node
// Data quality (flag, explain and account) and the workspace analytics on small hand-made files
// whose statistics are worked out by hand: n, mean, median, P90, quartiles, grouped medians,
// targets, stage contribution, distribution and ranking. Medians come from detail records: the
// overall median is never a median (or mean) of group medians.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildDashboard } from "../../../src/workspace/dashboard";
import { at, csv, pipeline, sample, setRole } from "./helpers";
import { NodeEngine } from "./nodeEngine";

let db: NodeEngine;
beforeAll(async () => {
  db = await NodeEngine.create();
});
afterAll(async () => {
  await db.dispose();
});

const LOS = "arrival_time__departure_time";

/** Department A: 11 stays of 1..11 min; department B: 3 stays of 100, 200, 300 min. */
function pinnedFile() {
  const rows: (string | number)[][] = [];
  for (let i = 1; i <= 11; i++) rows.push([`A${i}`, "A", at(i * 60), at(i * 60 + i)]);
  [100, 200, 300].forEach((d, i) => rows.push([`B${i}`, "B", at(2000 + i * 400), at(2000 + i * 400 + d)]));
  return csv(["encounter_id", "department", "arrival_time", "departure_time"], rows);
}

describe("data quality", () => {
  // 20 clean encounters plus one example of every defect.
  function defectsFile() {
    const rows: (string | null)[][] = [];
    for (let i = 0; i < 20; i++) rows.push([`E${i}`, at(i * 30), at(i * 30 + 15), at(i * 30 + 120 + i)]);
    rows.push(["E0", at(0), at(15), at(120)]); // exact repeat of E0
    rows.push(["C1", at(700), at(710), at(800)], ["C1", at(700), at(710), at(900)]); // same key, conflicting values
    rows.push([null, at(900), at(910), at(990)]); // no identifier
    rows.push(["M1", at(1000), at(1010), null]); // no departure
    rows.push(["M2", "not a time", at(1110), at(1200)]); // unreadable arrival
    rows.push(["N1", at(1300), at(1310), at(1250)]); // departure before arrival
    rows.push(["Q1", at(1400), at(1390), at(1500)]); // provider before arrival: out of sequence
    return csv(["encounter_id", "arrival_time", "provider_time", "departure_time"], rows);
  }

  it("accounts for every source row as ready, flagged or excluded, with reasons", async () => {
    const { model } = await pipeline(db, defectsFile(), "ed");
    const q = model.quality;
    expect(q.sourceRows).toBe(28);
    expect(q.ready + q.flagged + q.excluded).toBe(q.sourceRows);
    const rows = Object.fromEntries(q.reasons.map((r) => [r.code, r]));
    expect(rows.duplicate_record).toMatchObject({ action: "excluded", scope: "row", rows: 1 });
    expect(rows.conflicting_duplicate).toMatchObject({ action: "excluded", rows: 2 });
    expect(rows.missing_identifier).toMatchObject({ action: "excluded", rows: 1 });
    expect(rows["missing:departure_time"].rows).toBe(1);
    expect(rows["malformed:arrival_time"].rows).toBe(1);
    expect(rows[`negative_duration:${LOS}`].rows).toBe(1);
    expect(rows.out_of_sequence).toMatchObject({ action: "flagged", rows: 1 });
    // Against length of stay: 20 clean + Q1 measured; the other seven rows are excluded.
    expect(q.excluded).toBe(7);
    expect(model.primary.eligible).toBe(21);
    expect(model.primary.population).toBe(24);
  });

  it("excludes personal-information columns from the model", async () => {
    const rows = Array.from({ length: 15 }, (_, i) => [`E${i}`, `Patient Name ${i}`, at(i * 10), at(i * 10 + 50)]);
    const { profile, mapping, model } = await pipeline(db, csv(["encounter_id", "patient_name", "arrival_time", "departure_time"], rows), "ed");
    expect(profile.columns[1].sensitive).not.toBeNull();
    expect(mapping.assign[1]).toBeNull();
    expect(model.dimensions.map((d) => d.key)).not.toContain("patient_name");
    const cols = (await db.rows("SELECT column_name FROM (DESCRIBE ws_turnaround_times)")).map((r) => String(r.column_name));
    expect(cols.some((c) => c.includes("c1"))).toBe(false);
  });
});

describe("pinned statistics", () => {
  async function pinned(target?: number) {
    return pipeline(db, pinnedFile(), "ed", (m) => {
      if (target) m.targets[LOS] = target;
    });
  }

  it("computes n, mean, median, P90, quartiles, min and max from detail records", async () => {
    const { analytics } = await pinned();
    const r = await analytics.query(LOS, null, null, { stats: ["workflow_count", "tat_mean_minutes", "tat_median_minutes", "tat_p90_minutes", "tat_p25_minutes", "tat_p75_minutes", "tat_min_minutes", "tat_max_minutes"] });
    const v = r.rows[0].values;
    expect(v.workflow_count.value).toBe(14);
    expect(v.tat_mean_minutes.value).toBeCloseTo(666 / 14, 6);
    expect(v.tat_median_minutes.value).toBe(7.5);
    expect(v.tat_p90_minutes.value).toBeCloseTo(170, 6);
    expect(v.tat_p25_minutes.value).toBeCloseTo(4.25, 6);
    expect(v.tat_p75_minutes.value).toBeCloseTo(10.75, 6);
    expect(v.tat_min_minutes.value).toBe(1);
    expect(v.tat_max_minutes.value).toBe(300);
    expect(v.tat_median_minutes.display).toBe("7.5 min");
  });

  it("computes each group's median from that group's records, and never the overall median from group medians", async () => {
    const { analytics } = await pinned();
    const g = await analytics.query(LOS, "department", null, { stats: ["tat_median_minutes", "tat_p90_minutes"] });
    const med = Object.fromEntries(g.rows.map((row) => [row.dimensions.department.value, row.values.tat_median_minutes.value]));
    expect(med).toEqual({ A: 6, B: 200 });
    expect(g.rows.find((row) => row.dimensions.department.value === "A")!.values.tat_p90_minutes.value).toBeCloseTo(10, 6);
    const overall = g.totals!.values.tat_median_minutes.value;
    expect(overall).toBe(7.5);
    expect(overall).not.toBe((6 + 200) / 2); // median of medians would be 103
    expect(overall).not.toBe((11 * 6 + 3 * 200) / 14); // weighted mean of medians would be 47.57
  });

  it("marks values from small groups as unstable instead of hiding them", async () => {
    const { analytics } = await pinned();
    const g = await analytics.query(LOS, "department", null, { stats: ["tat_median_minutes", "tat_p90_minutes"] });
    const b = g.rows.find((row) => row.dimensions.department.value === "B")!;
    expect(b.values.tat_median_minutes.status).toBe("below_display_min_n");
    expect(b.values.tat_median_minutes.display).toContain("†");
    expect(b.values.tat_median_minutes.value).toBe(200);
  });

  it("reports a user-provided target as such, and none by default", async () => {
    const none = await pinned();
    const r0 = await none.analytics.query(LOS, null, null);
    expect(r0.rows[0].target).toBeUndefined();
    expect(r0.rows[0].values.within_target_share).toBeUndefined();
    const { analytics, model } = await pinned(60);
    expect(model.primary.targetLabel).toBe("User-provided target");
    const r = await analytics.query(LOS, null, null);
    expect(r.rows[0].values.within_target_share.value).toBeCloseTo(11 / 14, 6);
    expect(r.rows[0].target!.tat_median_minutes).toMatchObject({ status: "within_target", threshold: 60, target_type: "user_target" });
  });

  it("filters by a group with parameters, and ranks groups by their own medians", async () => {
    const { analytics } = await pinned();
    const f = await analytics.query(LOS, null, { dimension: "department", value: "B" }, { stats: ["tat_median_minutes"] });
    expect(f.rows[0].values.workflow_count.value).toBe(3);
    expect(f.rows[0].values.tat_median_minutes.value).toBe(200);
    const quote = await analytics.query(LOS, null, { dimension: "department", value: "B' OR '1'='1" }, { stats: ["tat_median_minutes"] });
    // The quoted value is a parameter: it matches no group. Contract (empty_group): count 0, statistics null.
    expect(quote.rows[0].values.workflow_count).toMatchObject({ value: 0, n: 0 });
    expect(quote.rows[0].values.tat_median_minutes).toMatchObject({ value: null, status: "no_data" });
    await expect(analytics.query(LOS, "department; DROP TABLE ws_source", null)).rejects.toThrow();
  });

  it("puts every measured record in exactly one distribution band", async () => {
    const { analytics } = await pinned();
    const d = await analytics.distribution(LOS, null);
    expect(d.rows.reduce((s, row) => s + (row.values.workflow_count.value ?? 0), 0)).toBe(14);
  });

  it("splits measured path time between consecutive stages (time-weighted)", async () => {
    const rows = Array.from({ length: 24 }, (_, i) => [`E${i}`, at(i * 60), at(i * 60 + 10), at(i * 60 + 40)]);
    const { model, analytics } = await pipeline(db, csv(["encounter_id", "arrival_time", "provider_time", "departure_time"], rows), "ed");
    expect(model.stages!.completePaths).toBe(24);
    expect(model.stages!.stages.map((s) => [s.metric, Math.round(s.share * 1000) / 1000])).toEqual([
      ["arrival_time__provider_time", 0.25],
      ["provider_time__departure_time", 0.75],
    ]);
    const dash = await buildDashboard(analytics, model.primary.key, null);
    expect(dash.kpis.find((k) => k.key === "bottleneck")!.cell.display).toBe("75.0%");
  });
});

describe("generated dashboard", () => {
  it("chooses visuals from the workflow and mapping, with 4-6 KPIs and calendar views only when confirmed", async () => {
    const run = (calendar: "yes" | "unsure") => pipeline(db, sample("ed_encounter_sample.csv"), "ed", (m) => (m.calendar = calendar));
    const off = await run("unsure");
    const d0 = await buildDashboard(off.analytics, off.model.primary.key, null);
    expect(d0.kpis.length).toBeGreaterThanOrEqual(4);
    expect(d0.kpis.length).toBeLessThanOrEqual(6);
    const ids0 = d0.sections.flatMap((s) => s.cards.map((c) => c.id));
    expect(ids0.some((id) => /calendar|week|month/.test(id))).toBe(false);
    const on = await run("yes");
    const d1 = await buildDashboard(on.analytics, on.model.primary.key, null);
    const kinds1 = d1.sections.flatMap((s) => s.cards.flatMap((c) => c.views.map((v) => v.visual.key)));
    expect(kinds1.some((k) => /week|month/.test(k))).toBe(true);
  });

  it("lab sample: pinned quality and headline figures", async () => {
    const { model, analytics } = await pipeline(db, sample("lab_turnaround_sample.csv"), "lab", (m, names) => setRole(m, names, "result_time", "result_time"));
    expect([model.quality.sourceRows, model.quality.ready, model.quality.flagged, model.quality.excluded]).toEqual([565, 548, 4, 13]);
    const d = await buildDashboard(analytics, model.primary.key, null);
    const k = Object.fromEntries(d.kpis.map((x) => [x.key, x.cell.display]));
    expect(k).toMatchObject({ records: "552", median: "62.0 min", p90: "153.7 min" });
  });
});
