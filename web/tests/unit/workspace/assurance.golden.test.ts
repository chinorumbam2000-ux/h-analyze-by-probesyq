// @vitest-environment node
// Analytical assurance, workspace side (ADR-012):
//  1. Golden files: the workspace pipeline (DuckDB-Wasm) reproduces every HAND-DERIVED value in
//     analytics/assurance/golden/*.expected.json (quality, reasons, eligibility, every statistic,
//     groups with odd and even sizes, targets, stage contribution). Python's reference
//     implementation is checked against the same hand values (tests/test_reference_oracle.py).
//  2. Format equivalence: the same file as CSV, XLSX (real date cells) and Parquet (text and
//     typed TIMESTAMP columns) gives identical eligible n, exclusions, statistics, groups, target
//     status and quality flags. Parquet is decoded in JavaScript (hyparquet), as in the browser.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parquetWriteBuffer } from "hyparquet-writer";
import * as XLSX from "xlsx";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openWorkbook, sheetToCsv } from "../../../src/workspace/xlsx-convert";
import type { CaseInput } from "./assurance";
import { ALL_STATS, REF_STAT, ROOT, close, loadCase } from "./assurance";
import { NodeEngine } from "./nodeEngine";

let db: NodeEngine;
/** Passed checks, for the build's analytical_assurance.json (only reached when every assertion held). */
const passed: { check: string; assertions: number }[] = [];
const done = (check: string) => passed.push({ check, assertions: expect.getState().assertionCalls });
const GOLDEN_RESULTS = resolve(ROOT, "generated/assurance/workspace_golden.json");

beforeAll(async () => {
  db = await NodeEngine.create();
});
afterAll(async () => {
  await db.dispose();
  mkdirSync(dirname(GOLDEN_RESULTS), { recursive: true });
  writeFileSync(GOLDEN_RESULTS, JSON.stringify({ engine: "workspace (DuckDB-Wasm)", checks: passed, expected_checks: 8 }, null, 1));
});

interface Golden {
  file: string;
  workflow: "lab" | "ed";
  mapping: Record<string, string>;
  targets: Record<string, number>;
  quality: Record<string, number>;
  metrics: Record<string, { primary: boolean; in_path: boolean; population: number; eligible: number; flagged: number }>;
  reasons: { code: string; action: string; scope: string; metric: string | null; rows: number }[];
  totals: Record<string, Record<string, number>>;
  groups: Record<string, Record<string, Record<string, Record<string, number>>>>;
  stages: { completePaths: number; stages: Record<string, { total: number; mean: number; median: number; share: number }> };
  bottleneck_named: boolean;
}

const golden = (name: string): Golden => JSON.parse(readFileSync(resolve(ROOT, `analytics/assurance/golden/${name}_golden.expected.json`), "utf-8"));
const text = (g: Golden) => readFileSync(resolve(ROOT, g.file), "utf-8");
const input = (g: Golden, extra: Partial<CaseInput> = {}): CaseInput => ({ csv: text(g), workflow: g.workflow, mapping: g.mapping, targets: g.targets, ...extra });
const reasonKey = (r: { code: string; metric: string | null }) => `${r.code}|${r.metric ?? ""}`;

describe.each(["lab", "ed"])("golden %s file: workspace = hand-derived truth", (name) => {
  const g = golden(name);

  it("accounts for every row exactly as derived by hand", async () => {
    const { model } = await loadCase(db, input(g));
    const q = model.quality;
    expect({ sourceRows: q.sourceRows, population: q.population, ready: q.ready, flagged: q.flagged, excluded: q.excluded }).toEqual(g.quality);
    const reasons = q.reasons.map((r) => ({ code: r.code, action: r.action, scope: r.scope, metric: r.metric, rows: r.rows }));
    expect([...reasons].sort((a, b) => reasonKey(a).localeCompare(reasonKey(b)))).toEqual([...g.reasons].sort((a, b) => reasonKey(a).localeCompare(reasonKey(b))));
    expect(model.metrics.map((m) => m.key).sort()).toEqual(Object.keys(g.metrics).sort());
    for (const m of model.metrics) {
      const e = g.metrics[m.key];
      expect({ primary: m.primary, in_path: m.inPath, population: m.population, eligible: m.eligible, flagged: m.flagged }, m.key).toEqual(e);
    }
    done(`golden ${name}: row accounting, reasons, eligibility`);
  });

  it("computes every statistic, group and target status as derived by hand", async () => {
    const { analytics } = await loadCase(db, input(g));
    for (const [metric, want] of Object.entries(g.totals)) {
      const r = await analytics.query(metric, null, null, { stats: ALL_STATS });
      const row = r.rows[0];
      for (const [k, v] of Object.entries(want)) expect(close(row.values[REF_STAT[k]].value, v), `${metric} ${k}: ${row.values[REF_STAT[k]].value} vs ${v}`).toBe(true);
      const t = row.target?.tat_median_minutes;
      expect(t?.status).toBe(want.median <= g.targets[metric] ? "within_target" : "outside_target");
    }
    for (const [metric, dims] of Object.entries(g.groups)) {
      for (const [dim, groups] of Object.entries(dims)) {
        const r = await analytics.query(metric, dim, null, { stats: ALL_STATS });
        expect(r.rows.map((x) => String(x.dimensions[dim].value)).sort()).toEqual(Object.keys(groups).sort());
        for (const row of r.rows) {
          const want = groups[String(row.dimensions[dim].value)];
          for (const [k, v] of Object.entries(want)) expect(close(row.values[REF_STAT[k]].value, v), `${dim}=${row.dimensions[dim].value} ${k}`).toBe(true);
        }
      }
    }
    done(`golden ${name}: statistics, groups, target status`);
  });

  it("decomposes stage time over complete paths as derived by hand", async () => {
    const { model } = await loadCase(db, input(g));
    const st = model.stages!;
    expect(st.completePaths).toBe(g.stages.completePaths);
    for (const s of st.stages) {
      const e = g.stages.stages[s.metric];
      expect(close(s.share, e.share) && close(s.meanMinutes, e.mean) && close(s.medianMinutes, e.median) && close(s.meanMinutes * st.completePaths, e.total), s.metric).toBe(true);
    }
    expect(Math.abs(st.stages.reduce((k, s) => k + s.share, 0) - 1)).toBeLessThan(1e-9);
    done(`golden ${name}: stage contribution`);
  });
});

// ------------------------------------------------------------------------------ formats
/** Every output that matters, for a deep comparison across file formats. */
async function outputs(c: CaseInput) {
  const { model, analytics } = await loadCase(db, c);
  const q = model.quality;
  const out: Record<string, unknown> = {
    quality: [q.sourceRows, q.population, q.ready, q.flagged, q.excluded],
    reasons: q.reasons.map((r) => [r.code, r.action, r.metric, r.rows]).sort(),
    metrics: model.metrics.map((m) => [m.key, m.population, m.eligible, m.flagged]),
    stages: model.stages && [model.stages.completePaths, ...model.stages.stages.map((s) => [s.metric, s.share, s.meanMinutes, s.medianMinutes])],
  };
  for (const m of model.metrics) {
    const t = await analytics.query(m.key, null, null, { stats: ALL_STATS });
    out[`total:${m.key}`] = [t.rows[0].values, t.rows[0].target ?? null];
    for (const d of model.dimensions.filter((x) => !x.derived)) {
      const r = await analytics.query(m.key, d.key, null, { stats: ALL_STATS });
      out[`${m.key}:${d.key}`] = r.rows.map((x) => [x.dimensions[d.key].value, x.values, x.target ?? null]);
    }
  }
  return out;
}

function expectEquivalent(a: unknown, b: unknown, path = "") {
  if (typeof a === "number" && typeof b === "number") {
    expect(close(a, b), `${path}: ${a} vs ${b}`).toBe(true);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    expect(a.length, `${path} length`).toBe(b.length);
    a.forEach((x, i) => expectEquivalent(x, b[i], `${path}[${i}]`));
    return;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    expect(Object.keys(a).sort(), `${path} keys`).toEqual(Object.keys(b).sort());
    for (const k of Object.keys(a)) expectEquivalent((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    return;
  }
  expect(a, path).toEqual(b);
}

const TS_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const serial = (s: string) => {
  const [d, t] = s.split(" ");
  const [y, m, day] = d.split("-").map(Number);
  const [hh, mm, ss] = t.split(":").map(Number);
  return (Date.UTC(y, m - 1, day, hh, mm, ss) - Date.UTC(1899, 11, 30)) / 86_400_000;
};

/** A real spreadsheet: timestamps as date cells (serial numbers with a date format), text as text. */
function toXlsx(csvText: string): Uint8Array {
  const lines = csvText.trim().split("\n").map((l) => l.split(","));
  const ws: XLSX.WorkSheet = {};
  lines.forEach((cells, r) =>
    cells.forEach((v, c) => {
      if (v === "") return;
      const ref = XLSX.utils.encode_cell({ r, c });
      ws[ref] = r > 0 && TS_RE.test(v) ? { t: "n", v: serial(v), z: "yyyy-mm-dd hh:mm:ss" } : { t: "s", v };
    }),
  );
  ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lines.length - 1, c: lines[0].length - 1 } });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, ws, "Data");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

/** Parquet (Snappy), every column as text, or the given timestamp columns typed as TIMESTAMP. */
function toParquet(csvText: string, typed: string[]): Uint8Array {
  const lines = csvText.trim().split("\n").map((l) => l.split(","));
  const [header, ...rows] = lines;
  const columnData = header.map((name, c) => {
    const raw = rows.map((r) => (r[c] === "" ? null : r[c]));
    if (!typed.includes(name)) return { name, data: raw, type: "STRING" as const, nullable: true };
    return { name, data: raw.map((v) => (v === null ? null : new Date(`${v.replace(" ", "T")}Z`))), type: "TIMESTAMP" as const, nullable: true };
  });
  return new Uint8Array(parquetWriteBuffer({ columnData }));
}

describe.each(["lab", "ed"])("format equivalence on the golden %s file", (name) => {
  const g = golden(name);

  it("CSV, XLSX and Parquet produce identical results", async () => {
    const fromCsv = await outputs(input(g));
    const book = openWorkbook(toXlsx(text(g))).book;
    const sheet = sheetToCsv(book, "Data", 1_000_000);
    const fromXlsx = await outputs(input(g, { csv: undefined, sheet: { csv: sheet.csv, header: sheet.header, name: "Data" } }));
    expectEquivalent(fromXlsx, fromCsv, "xlsx");
    const fromParquet = await outputs(input(g, { csv: undefined, kind: "parquet", bytes: toParquet(text(g), []) }));
    expectEquivalent(fromParquet, fromCsv, "parquet");
    // Typed TIMESTAMP columns: only for a file whose timestamps are all readable (a typed column
    // cannot hold "pending"); the ED golden file has none, so its results must be identical too.
    if (!text(g).includes("pending")) {
      const ts = Object.entries(g.mapping).filter(([, role]) => role.endsWith("_time")).map(([col]) => col);
      const typed = await outputs(input(g, { csv: undefined, kind: "parquet", bytes: toParquet(text(g), ts) }));
      expectEquivalent(typed, fromCsv, "parquet-typed");
    }
    done(`format equivalence ${name}: CSV = XLSX = Parquet${text(g).includes("pending") ? "" : " = typed Parquet"}`);
  }, 60_000);
});
