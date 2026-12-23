// @vitest-environment node
// Ask H-Analyze, "My data": controlled intents over the workspace metric registry, evidence for
// every number, follow-ups, declines (SQL, record-level, clinical, unavailable metric, calendar,
// public data), and the workspace store: the full sample path and Clear workspace.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkspaceAnalytics } from "../../../src/workspace/analytics";
import { WorkspaceAskEngine } from "../../../src/workspace/ask";
import { askBridge } from "../../../src/workspace/bridge";
import { WorkspaceStore } from "../../../src/workspace/store";
import type { Registry } from "../../../src/data/types";
import { registry } from "../fixtures";
import { pipeline, sample } from "./helpers";
import { NodeEngine } from "./nodeEngine";

let db: NodeEngine;
let analytics: WorkspaceAnalytics;
let ask: WorkspaceAskEngine;

beforeAll(async () => {
  db = await NodeEngine.create();
  const p = await pipeline(db, sample("ed_encounter_sample.csv"), "ed", (m) => (m.targets.arrival_time__departure_time = 240));
  analytics = p.analytics;
  ask = new WorkspaceAskEngine(analytics, { mapping: [{ column: "arrival_time", meaning: "Arrival" }], sourceLabel: "synthetic ED sample (CSV)" });
});
afterAll(async () => {
  await db.dispose();
});

describe("workspace questions", () => {
  it("offers starter questions built from the mapped fields", () => {
    const s = ask.starters();
    expect(s.length).toBeGreaterThanOrEqual(4);
    expect(s.join(" ")).toMatch(/length of stay/i);
    expect(s.join(" ")).not.toMatch(/triage/i); // no triage timestamp was mapped
  });

  it("looks up a measure with evidence from the uploaded workspace", async () => {
    const a = await ask.ask("What is the median length of stay?");
    expect(a).toMatchObject({ kind: "answer", intentKey: "ws_lookup" });
    expect(a.headline).toContain("206.0 min");
    const e = a.evidence[0];
    expect(e.metric).toBe("arrival_time__departure_time.tat_median_minutes");
    expect(e.sample_size).toBe(413);
    expect(e.source_query_id).toMatch(/^workspace:/);
    expect(e.data_tier).toMatch(/My uploaded data/);
  });

  it("uses the previous question for a follow-up", async () => {
    await ask.ask("What is the median length of stay?");
    const a = await ask.ask("What about P90?");
    expect(a.contextUsed).toBe(true);
    expect(a.headline).toContain("463.2 min");
  });

  it("filters, compares and ranks groups", async () => {
    ask.clear();
    const f = await ask.ask("What is the median length of stay for ESI 3?");
    expect(f.headline).toContain("236.0 min");
    const c = await ask.ask("How does length of stay differ by acuity?");
    expect(c.intentKey).toBe("ws_compare");
    expect(c.groups.length).toBeGreaterThanOrEqual(3);
    const r = await ask.ask("Which disposition has the longest median length of stay?");
    expect(r.intentKey).toBe("ws_ranking");
  });

  it("answers where time accumulates, about data quality and against the user-provided target", async () => {
    const b = await ask.ask("Where does most workflow time accumulate?");
    expect(b.intentKey).toBe("ws_bottleneck");
    expect(b.headline).toContain("Provider assessment → Departure");
    expect(b.headline).toContain("81.1%");
    const q = await ask.ask("What data-quality issues were found?");
    expect(q.intentKey).toBe("ws_quality");
    const t = await ask.ask("How many stays were within the target?");
    expect(t.evidence[0].metric).toBe("arrival_time__departure_time.within_target_share");
    expect(t.headline).toContain("62.0%");
    expect(t.headline).toMatch(/user-provided target/);
    expect(t.groups[0].targetName).toBe("user-provided target");
  });

  it("adds a causal caveat instead of inventing a cause", async () => {
    const a = await ask.ask("Why do ESI 3 patients stay longer?");
    expect([...a.points, ...a.limitations, a.interpretation ?? ""].join(" ")).toMatch(/not (a )?cause|association/i);
  });

  it("declines SQL, record-level, clinical, unavailable, calendar and public-data questions", async () => {
    const cases: [string, string][] = [
      ["SELECT * FROM ws_source", "sql"],
      ["Show me the MRN of the patients who waited longest", "patient_level"],
      ["What treatment should ESI 2 patients get?", "clinical"],
      ["What is the arrival to triage time?", "unavailable_metric"],
      ["What is the monthly trend of length of stay?", "calendar"],
      ["What does the MIMIC data show for length of stay?", "context"],
    ];
    for (const [q, reason] of cases) {
      const a = await ask.ask(q);
      expect(a.kind, q).toBe("decline");
      expect(a.reason, q).toBe(reason);
      expect(a.evidence, q).toEqual([]);
    }
  });
});

describe("workspace store", () => {
  it("runs the sample path and Clear workspace forgets everything", async () => {
    const engine = await NodeEngine.create();
    let disposed = false;
    const original = engine.dispose.bind(engine);
    engine.dispose = async () => {
      disposed = true;
      await original();
    };
    const store = new WorkspaceStore(() => engine);
    store.baseRegistry = registry as unknown as Registry;
    await store.loadSample("ed");
    let s = store.getSnapshot();
    expect(s.file).toMatchObject({ kind: "csv", synthetic: "ed", rows: 422 });
    expect(s.workflow).toBe("ed");
    store.startMapping();
    await store.confirmMapping();
    expect(store.getSnapshot().step).toBe("quality");
    await store.buildAnalysis();
    s = store.getSnapshot();
    expect(s.step).toBe("analysis");
    expect(s.dashboard!.kpis.length).toBeGreaterThanOrEqual(4);
    expect(askBridge.getSnapshot()).toMatchObject({ context: "workspace" });
    await store.ask!.ask("What is the median length of stay?");
    expect(store.ask!.getSnapshot().turns).toHaveLength(1);

    // Revisiting mapping keeps the file and the analysis.
    store.goto("mapping");
    expect(store.getSnapshot().file).not.toBeNull();
    store.goto("analysis");
    expect(store.getSnapshot().step).toBe("analysis");

    await store.clear();
    s = store.getSnapshot();
    expect(s).toMatchObject({ step: "data", file: null, profile: null, mapping: null, model: null, dashboard: null, analysisBuilt: false, choice: null });
    expect(store.ask).toBeNull();
    expect(askBridge.getSnapshot()).toEqual({ link: null, context: "public" });
    expect(disposed).toBe(true);
  });

  it("shows a generic message for engine errors (no file contents)", async () => {
    const engine = await NodeEngine.create();
    const store = new WorkspaceStore(() => engine);
    const f = new File(["id,a\n1,\"PRIVATEVALUE"], "bad.xlsx");
    await store.selectFile(f);
    const e = store.getSnapshot().error!;
    expect(e).toBeTruthy();
    expect(e).not.toContain("PRIVATEVALUE");
    await store.clear();
  });
});
