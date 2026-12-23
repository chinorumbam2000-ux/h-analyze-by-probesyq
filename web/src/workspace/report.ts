// Downloads of the Healthcare Data Workspace. Files are created in the browser (Blob + a
// download link); nothing is uploaded. No export contains source rows: the analysis summary
// holds aggregate results, quality counts and the mapping; the mapping file holds column names,
// confirmed meanings and settings only.
import type { Result } from "../data/types";
import type { WorkspaceAnalytics } from "./analytics";
import { DETAIL_STATS } from "./analytics";
import { groupable } from "./dashboard";
import type { CalendarAnswer, MappingState } from "./mapping";
import type { DatasetProfile } from "./profile";
import type { WorkflowKey } from "./semantics";
import { WORKFLOWS, roleOf } from "./semantics";

export const MAPPING_FORMAT = "h-analyze-workspace-mapping";
export const SUMMARY_FORMAT = "h-analyze-workspace-summary";

export interface MappingFile {
  format: typeof MAPPING_FORMAT;
  version: 1;
  workflow: WorkflowKey;
  columns: { name: string; role: string | null; meaning_confirmed: boolean; timestamp_format: string | null }[];
  calendar: CalendarAnswer;
  targets: Record<string, number>;
  contains_row_level_data: false;
}

export function mappingFile(m: MappingState, profile: DatasetProfile): MappingFile {
  return {
    format: MAPPING_FORMAT,
    version: 1,
    workflow: m.workflow,
    columns: profile.columns.map((c, i) => ({
      name: c.name,
      role: m.assign[i],
      meaning_confirmed: !!m.ambiguous[i] && m.confirmed[i],
      timestamp_format: m.assign[i] && roleOf(m.workflow, m.assign[i]!)?.kind === "timestamp" ? m.formats[i] : null,
    })),
    calendar: m.calendar,
    targets: m.targets,
    contains_row_level_data: false,
  };
}

export interface ImportOutcome {
  mapping: MappingState;
  applied: number;
  missing: string[];
  ignored: string[];
}

/** Apply a downloaded mapping to the current file: columns are matched by name; missing ones are reported. */
export function applyMappingFile(raw: unknown, profile: DatasetProfile, current: MappingState): ImportOutcome {
  const f = raw as Partial<MappingFile>;
  if (!f || f.format !== MAPPING_FORMAT || f.version !== 1 || !Array.isArray(f.columns)) throw new Error("This is not an H-Analyze mapping file.");
  if (f.workflow !== "lab" && f.workflow !== "ed") throw new Error("The mapping names an unsupported workflow.");
  const wf = WORKFLOWS[f.workflow];
  const byName = new Map(profile.columns.map((c) => [c.name.trim().toLowerCase(), c.index]));
  const mapping: MappingState = {
    workflow: f.workflow,
    assign: profile.columns.map(() => null),
    confirmed: profile.columns.map(() => false),
    ambiguous: current.workflow === f.workflow ? [...current.ambiguous] : profile.columns.map(() => null),
    formats: profile.columns.map((c) => c.timestamp?.format ?? null),
    calendar: f.calendar === "yes" || f.calendar === "no" ? f.calendar : "unsure",
    targets: {},
  };
  let applied = 0;
  const missing: string[] = [];
  const ignored: string[] = [];
  for (const c of f.columns) {
    if (!c || typeof c.name !== "string") continue;
    if (!c.role) continue;
    const i = byName.get(c.name.trim().toLowerCase());
    if (i === undefined) {
      missing.push(c.name);
      continue;
    }
    if (!wf.roles.some((r) => r.key === c.role) || profile.columns[i].sensitive) {
      ignored.push(c.name);
      continue;
    }
    mapping.assign[i] = c.role;
    mapping.confirmed[i] = !!c.meaning_confirmed;
    if (c.timestamp_format && typeof c.timestamp_format === "string") mapping.formats[i] = c.timestamp_format;
    applied++;
  }
  if (f.targets && typeof f.targets === "object") {
    for (const [k, v] of Object.entries(f.targets)) if (typeof v === "number" && v > 0 && v < 1e6) mapping.targets[k] = v;
  }
  return { mapping, applied, missing, ignored };
}

function resultRows(r: Result, metricLabel: string) {
  const dim = r.request.dimensions?.[0] ?? null;
  return r.rows.map((row) => ({
    measure: metricLabel,
    dimension: dim ? r.dimensions[0].label : "All records",
    group: dim ? row.dimensions[dim].label : "All records",
    ...Object.fromEntries(Object.entries(row.values).map(([k, c]) => [k, c.value === null ? null : Math.round(c.value * 1000) / 1000])),
    unstable_small_n: Object.values(row.values).some((c) => c.status === "below_display_min_n"),
  }));
}

/** Aggregate summary of the current analysis (no source rows). */
export async function analysisSummary(a: WorkspaceAnalytics, m: MappingState, profile: DatasetProfile, source: { kind: string; sheet: string | null; synthetic: boolean }) {
  const model = a.model;
  const measures = [];
  const groupRows: Record<string, unknown>[] = [];
  for (const metric of model.metrics) {
    const total = await a.query(metric.key, null, null, { stats: DETAIL_STATS });
    const groups: Record<string, unknown> = {};
    groupRows.push(...resultRows(total, metric.label));
    for (const d of groupable(a, metric)) {
      const r = await a.query(metric.key, d.key, null, { stats: DETAIL_STATS, limit: 50 });
      groups[d.key] = resultRows(r, metric.label);
      groupRows.push(...resultRows(r, metric.label));
    }
    measures.push({
      key: metric.key,
      display_name: metric.label,
      workflow: metric.workflow,
      start_event: metric.startLabel,
      end_event: metric.endLabel,
      unit: metric.unit,
      primary: metric.primary,
      eligible_population: metric.eligibleLabel,
      population: metric.population,
      sample_size: metric.eligible,
      flagged: metric.flagged,
      exclusions: metric.exclusions,
      allowed_dimensions: metric.allowedDimensions,
      limitations: metric.limitations,
      target: metric.target === null ? null : { threshold_minutes: metric.target, label: "User-provided target" },
      overall: resultRows(total, metric.label)[0],
      by_dimension: groups,
    });
  }
  const json = {
    format: SUMMARY_FORMAT,
    version: 1,
    generated_at: new Date().toISOString(),
    generated_by: "H-Analyze by ProbeSyQ · Healthcare Data Workspace (local, in-browser)",
    contains_row_level_data: false,
    source: { file_type: source.kind, worksheet: source.sheet, synthetic_sample: source.synthetic, rows: profile.rows, columns: profile.columns.length },
    workflow: { key: model.workflow, label: WORKFLOWS[model.workflow].label, grain: WORKFLOWS[model.workflow].grain },
    mapping: mappingFile(m, profile),
    calendar_analysis_enabled: model.calendar,
    data_quality: model.quality,
    measures,
    stage_contribution: model.stages,
    statistics_note: "Medians and percentiles are computed with quantile_cont over each group's own eligible records; no statistic is an average of other statistics. Values from groups below the display minimum (10 for medians and means, 30 for P90) are marked unstable_small_n.",
  };
  const cols = ["measure", "dimension", "group", ...DETAIL_STATS, "within_target_share", "unstable_small_n"];
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(","), ...groupRows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
  return { json, csv };
}

/** Save text as a file through a temporary object URL (no network request). */
export function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
