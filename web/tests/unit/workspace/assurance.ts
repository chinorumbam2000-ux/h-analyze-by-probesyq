// Shared helpers of the workspace analytical-assurance suites (ADR-012): load a file through the
// real workspace pipeline with an explicit, confirmed mapping (no column-name suggestions), read
// every statistic back, and compare with reference values within the contract tolerance.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { StatKey } from "../../../src/workspace/analytics";
import { WorkspaceAnalytics } from "../../../src/workspace/analytics";
import type { SqlEngine } from "../../../src/workspace/db";
import type { FileKind } from "../../../src/workspace/ingest";
import { loadIntoSource } from "../../../src/workspace/ingest";
import { initialMapping } from "../../../src/workspace/mapping";
import { buildModel } from "../../../src/workspace/model";
import { profileSource } from "../../../src/workspace/profile";
import type { WorkflowKey } from "../../../src/workspace/semantics";
import { suggestMapping } from "../../../src/workspace/suggest";

export const ROOT = resolve(__dirname, "../../../..");
export const VECTORS = resolve(ROOT, "generated/assurance/vectors.json");
export const RESULTS = resolve(ROOT, "generated/assurance/workspace_results.json");

/** Contract tolerance (statistical-contract.yml: tolerance). */
export const ABS_TOL = 1e-6;
export const REL_TOL = 1e-9;

export const ALL_STATS: StatKey[] = [
  "workflow_count",
  "tat_median_minutes",
  "tat_mean_minutes",
  "tat_p10_minutes",
  "tat_p25_minutes",
  "tat_p75_minutes",
  "tat_p90_minutes",
  "tat_min_minutes",
  "tat_max_minutes",
];

/** Reference statistic name -> workspace statistic. */
export const REF_STAT: Record<string, StatKey> = {
  n: "workflow_count",
  median: "tat_median_minutes",
  mean: "tat_mean_minutes",
  p10: "tat_p10_minutes",
  p25: "tat_p25_minutes",
  p75: "tat_p75_minutes",
  p90: "tat_p90_minutes",
  min: "tat_min_minutes",
  max: "tat_max_minutes",
  within_target_share: "within_target_share",
};

export const FAMILY: Record<string, string> = {
  n: "count",
  median: "quantile",
  p10: "quantile",
  p25: "quantile",
  p75: "quantile",
  p90: "quantile",
  mean: "mean",
  min: "min_max",
  max: "min_max",
  within_target_share: "rate",
};

export function close(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  const d = Math.abs(a - b);
  return d <= ABS_TOL || d <= REL_TOL * Math.abs(b);
}

/** Records every comparison: counts, failures and the largest difference per metric family. */
export class Recorder {
  comparisons = 0;
  failures: string[] = [];
  maxDiff: Record<string, number> = {};

  num(family: string, label: string, got: number | null | undefined, want: number | null | undefined) {
    this.comparisons++;
    const g = got ?? null;
    const w = want ?? null;
    if (g === null || w === null) {
      if (g !== w) this.failures.push(`${label}: workspace ${g} vs reference ${w}`);
      return;
    }
    const d = Math.abs(g - w);
    this.maxDiff[family] = Math.max(this.maxDiff[family] ?? 0, d);
    if (family === "count" ? g !== w : !close(g, w)) this.failures.push(`${label}: workspace ${g} vs reference ${w} (diff ${d})`);
  }

  same(label: string, got: unknown, want: unknown) {
    this.comparisons++;
    if (JSON.stringify(got) !== JSON.stringify(want)) this.failures.push(`${label}: workspace ${JSON.stringify(got)} vs reference ${JSON.stringify(want)}`);
  }
}

export interface CaseInput {
  csv?: string;
  bytes?: Uint8Array;
  kind?: FileKind;
  sheet?: { csv: string; header: string[]; name: string };
  workflow: WorkflowKey;
  mapping: Record<string, string>;
  targets: Record<string, number>;
  calendar?: "yes" | "no";
}

/** File -> profile -> the given confirmed mapping -> model -> analytics (the production path). */
export async function loadCase(db: SqlEngine, c: CaseInput) {
  const kind = c.kind ?? "csv";
  const loaded = c.sheet
    ? await loadIntoSource(db, "xlsx", { sheetCsv: c.sheet.csv, header: c.sheet.header, sheet: c.sheet.name })
    : await loadIntoSource(db, kind, { bytes: c.bytes ?? new TextEncoder().encode(c.csv!) });
  const profile = await profileSource(db, loaded.names);
  const mapping = initialMapping(c.workflow, profile, suggestMapping(c.workflow, profile));
  profile.columns.forEach((col, i) => {
    mapping.assign[i] = c.mapping[col.name] ?? null;
    mapping.confirmed[i] = true;
  });
  mapping.targets = { ...c.targets };
  mapping.calendar = c.calendar ?? "no";
  const model = await buildModel(db, mapping, profile);
  return { profile, mapping, model, analytics: new WorkspaceAnalytics(db, model) };
}

export function readVectors(): VectorFile {
  if (!existsSync(VECTORS)) {
    throw new Error(`Assurance vectors not found at ${VECTORS}. Generate them first: uv run python tests/reference_analytics/vectors.py`);
  }
  return JSON.parse(readFileSync(VECTORS, "utf-8")) as VectorFile;
}

// ---------------------------------------------------------------- vector file shapes
export interface RefSummary {
  n: number;
  median: number | null;
  mean: number | null;
  p10: number | null;
  p25: number | null;
  p75: number | null;
  p90: number | null;
  min: number | null;
  max: number | null;
  within_target_share?: number | null;
}
export interface RefGroup extends RefSummary {
  value: string;
}
export interface RefStages {
  completePaths: number;
  stages: { metric: string; total: number; mean: number; median: number; share: number }[];
}
export interface RefComparison {
  high: string;
  high_value: number;
  high_n: number;
  low: string;
  low_value: number;
  low_n: number;
  second: string;
  absolute_difference: number;
  percentage_difference: number | null;
  relative: number | null;
  direction: "similar" | "higher";
  eligible_groups: number;
}
export interface RefExecutive {
  kind: string;
  [k: string]: unknown;
}
export interface VectorCase {
  id: string;
  seed: number;
  workflow: WorkflowKey;
  csv: string;
  mapping: Record<string, string>;
  targets: Record<string, number>;
  expected: {
    quality: { sourceRows: number; population: number; ready: number; flagged: number; excluded: number };
    reasons: { code: string; action: string; scope: string; metric: string | null; rows: number }[];
    metrics: { key: string; start: string; end: string; in_path: boolean; primary: boolean; population: number; eligible: number; flagged: number; target: number | null }[];
    dimensions: Record<string, { value: string; n: number }[]>;
    totals: Record<string, RefSummary>;
    groups: Record<string, Record<string, RefGroup[]>>;
    filtered: { metric: string; filter: { dimension: string; value: string }; totals: RefSummary; groups: Record<string, RefGroup[]> }[];
    stages: RefStages | null;
    stages_filtered: { filter: { dimension: string; value: string }; stages: RefStages | null }[];
    reliability: { level: string; inputs: Record<string, number> };
    interpretation: {
      comparisons: Record<string, RefComparison | null>;
      distribution: { upper_tail: boolean; median: number | null; p90: number | null; n: number };
      bottleneck: { stage: string; share: number; next: string; next_share: number; difference_points: number; paths: number } | null;
      executive: RefExecutive[];
    };
  };
}
export interface VectorFile {
  format: string;
  contract: {
    contract_version: string;
    tolerance: { absolute: number; relative: number };
    display_rules: { min_n_display: Record<string, number> };
    complete_path: { min_complete_paths_for_bottleneck: number };
    reliability: { rules: Record<string, Record<string, number>>; group: Record<string, number>; levels: string[] };
    interpretation: Record<string, unknown>;
  };
  base_seed: number;
  count: number;
  cases: VectorCase[];
}
