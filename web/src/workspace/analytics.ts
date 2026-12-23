// Governed workspace statistics. Every statistic is computed by DuckDB from the eligible detail
// observations of the requested group (quantile_cont, as in the published engine): a median
// is never an average of medians. Results use the same shape as the published snapshot, so the
// dashboard's charts, tables and Ask H-Analyze's evidence read one result per question.
import type { Cell, DimValue, MetricMeta, Registry, Result, Row, TargetCell } from "../data/types";
import type { SqlEngine, SqlRow } from "./db";
import { fmtCount, fmtMinutes, fmtShare } from "./format";
import type { StageContribution, WorkspaceDimension, WorkspaceMetric, WorkspaceModel } from "./model";
import { NONE, NOT_RECORDED, dimExpr, stageContribution } from "./model";

export interface Filter {
  dimension: string;
  value: string;
}

/** Display minimums (same rule as the published metric registry): below these, values are flagged as unstable. */
export const MIN_N = { median: 10, mean: 10, quartile: 10, tail: 30 };
export const UNSTABLE_MARK = "†";

export const STATS = {
  workflow_count: { display: "Records analyzed", type: "count", unit: "count", min: 0 },
  tat_median_minutes: { display: "Median TAT", type: "distribution", unit: "minutes", min: MIN_N.median },
  tat_mean_minutes: { display: "Mean TAT", type: "distribution", unit: "minutes", min: MIN_N.mean },
  tat_p90_minutes: { display: "P90 TAT", type: "distribution", unit: "minutes", min: MIN_N.tail },
  tat_p10_minutes: { display: "P10 TAT", type: "distribution", unit: "minutes", min: MIN_N.tail },
  tat_p25_minutes: { display: "P25 TAT", type: "distribution", unit: "minutes", min: MIN_N.quartile },
  tat_p75_minutes: { display: "P75 TAT", type: "distribution", unit: "minutes", min: MIN_N.quartile },
  tat_min_minutes: { display: "Minimum TAT", type: "distribution", unit: "minutes", min: 0 },
  tat_max_minutes: { display: "Maximum TAT", type: "distribution", unit: "minutes", min: 0 },
  within_target_share: { display: "Within user-provided target", type: "rate", unit: "share", min: MIN_N.median },
} as const;

export type StatKey = keyof typeof STATS;

const SQL: Record<StatKey, string> = {
  workflow_count: "count(*)",
  tat_median_minutes: "quantile_cont(minutes, 0.5)",
  tat_mean_minutes: "avg(minutes)",
  tat_p90_minutes: "quantile_cont(minutes, 0.9)",
  tat_p10_minutes: "quantile_cont(minutes, 0.1)",
  tat_p25_minutes: "quantile_cont(minutes, 0.25)",
  tat_p75_minutes: "quantile_cont(minutes, 0.75)",
  tat_min_minutes: "min(minutes)",
  tat_max_minutes: "max(minutes)",
  within_target_share: "avg(CASE WHEN minutes <= ? THEN 1.0 ELSE 0.0 END)",
};

export const SUMMARY_STATS: StatKey[] = ["tat_median_minutes", "tat_p90_minutes", "tat_mean_minutes", "workflow_count"];
export const DETAIL_STATS: StatKey[] = ["workflow_count", "tat_median_minutes", "tat_mean_minutes", "tat_p90_minutes", "tat_min_minutes", "tat_max_minutes"];
export const BOX_STATS: StatKey[] = ["tat_p10_minutes", "tat_p25_minutes", "tat_median_minutes", "tat_p75_minutes", "tat_p90_minutes", "workflow_count"];

export function metaFor(stat: StatKey): MetricMeta {
  const s = STATS[stat];
  return {
    key: stat,
    display_name: s.display,
    type: s.type,
    unit: s.unit,
    description: s.display,
    aggregation: stat === "workflow_count" ? "count" : stat === "within_target_share" ? "share" : "quantile",
    quantile: null,
    min_n_display: s.min,
    disclosure: "workspace",
    target_comparable: stat === "tat_median_minutes",
  };
}

export function cellFor(stat: StatKey, value: number | null, n: number): Cell {
  const s = STATS[stat];
  // Contract (empty_group): a group with no eligible records has every statistic null, but its count is 0.
  if (n === 0 && s.unit === "count") return { value: 0, n, status: "ok", display: fmtCount(0) };
  if (value === null || n === 0) return { value: null, n, status: "no_data", display: "–" };
  const text = s.unit === "minutes" ? fmtMinutes(value) : s.unit === "share" ? fmtShare(value) : fmtCount(value);
  if (s.min && n < s.min) return { value, n, status: "below_display_min_n", display: `${text}${UNSTABLE_MARK}` };
  return { value, n, status: "ok", display: text };
}

/** The one target-status rule, for a user-provided threshold (no approaching band is assumed). */
export function targetCell(value: number | null, threshold: number | null): TargetCell | null {
  if (threshold === null) return null;
  const status = value === null ? null : value <= threshold ? "within_target" : "outside_target";
  return {
    target_code: "user_target",
    threshold,
    approaching_from: null,
    target_type: "user_target",
    status,
    status_label: status === "within_target" ? "Within target" : status === "outside_target" ? "Outside target" : null,
    gap: value === null ? null : value - threshold,
  };
}

const DOW = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function groupLabel(dimension: string, value: string): string {
  if (value === NONE) return NOT_RECORDED;
  if (dimension === "hour_of_day") return `${value.padStart(2, "0")}:00`;
  if (dimension === "day_of_week") return DOW[Number(value)] ?? value;
  if (dimension === "week") return `Week of ${value}`;
  return value;
}

function sortRows(dimension: string, rows: SqlRow[]): SqlRow[] {
  if (["hour_of_day", "day_of_week"].includes(dimension)) return [...rows].sort((a, b) => Number(a.g) - Number(b.g));
  if (["week", "month"].includes(dimension)) return [...rows].sort((a, b) => String(a.g).localeCompare(String(b.g)));
  return rows; // by volume, then name (SQL order)
}

export interface QueryOptions {
  stats?: StatKey[];
  /** Keep at most this many groups (largest first); the result says it was truncated. */
  limit?: number;
}

/** The analytical query cache: one Result per (metric, dimension, filter, statistics). */
export class WorkspaceAnalytics {
  private cache = new Map<string, Promise<Result>>();
  private stageCache = new Map<string, Promise<StageContribution | null>>();

  constructor(
    private readonly db: SqlEngine,
    readonly model: WorkspaceModel,
  ) {}

  metric(key: string): WorkspaceMetric {
    const m = this.model.metrics.find((x) => x.key === key);
    if (!m) throw new Error(`Unknown workspace metric ${key}`);
    return m;
  }

  dimension(key: string): WorkspaceDimension | undefined {
    return this.model.dimensions.find((d) => d.key === key);
  }

  query(metricKey: string, dimension: string | null, filter: Filter | null, opts: QueryOptions = {}): Promise<Result> {
    const metric = this.metric(metricKey);
    const stats = [...(opts.stats ?? SUMMARY_STATS)];
    if (!stats.includes("workflow_count")) stats.push("workflow_count");
    if (metric.target !== null && !stats.includes("within_target_share")) stats.push("within_target_share");
    const key = JSON.stringify([metricKey, dimension, filter, stats, opts.limit ?? null]);
    let hit = this.cache.get(key);
    if (!hit) {
      hit = this.run(metric, dimension, filter, stats, opts.limit ?? null);
      hit.catch(() => this.cache.delete(key));
      this.cache.set(key, hit);
    }
    return hit;
  }

  private async run(metric: WorkspaceMetric, dimension: string | null, filter: Filter | null, stats: StatKey[], limit: number | null): Promise<Result> {
    if (dimension && !metric.allowedDimensions.includes(dimension)) throw new Error(`Dimension ${dimension} is not available for ${metric.label}`);
    const select = stats.map((s) => `${SQL[s]} AS ${s}`).join(", ");
    const targetParams = stats.includes("within_target_share") ? [metric.target] : [];
    const where = [`metric = ?`];
    if (filter) where.push(`${dimExpr(filter.dimension)} = ?`);
    const base = `FROM ws_turnaround_times WHERE ${where.join(" AND ")}`;
    // Placeholders in order: the target (SELECT), the metric, the filter value.
    const params = [...targetParams, metric.key, ...(filter ? [filter.value] : [])];
    const totalsRow = (await this.db.rows(`SELECT ${select} ${base}`, params))[0];
    let groupRows: SqlRow[] = [];
    let truncated = false;
    if (dimension) {
      const g = dimExpr(dimension);
      groupRows = await this.db.rows(`SELECT ${g} AS g, ${select} ${base} GROUP BY g ORDER BY workflow_count DESC, g`, params);
      groupRows = sortRows(dimension, groupRows);
      if (limit && groupRows.length > limit) {
        groupRows = groupRows.slice(0, limit);
        truncated = true;
      }
    }
    const toRow = (r: SqlRow, dims: Record<string, DimValue>): Row => {
      const n = Number(r.workflow_count ?? 0);
      const values: Record<string, Cell> = {};
      for (const s of stats) values[s] = cellFor(s, r[s] === null ? null : Number(r[s]), n);
      const row: Row = { dimensions: dims, values };
      if (metric.target !== null) row.target = { tat_median_minutes: targetCell(values.tat_median_minutes?.value ?? null, metric.target) };
      return row;
    };
    const dimLabel = dimension ? (this.dimension(dimension)?.label ?? dimension) : null;
    const rows: Row[] = dimension
      ? groupRows.map((r) => toRow(r, { [dimension]: { value: String(r.g), label: groupLabel(dimension, String(r.g)) } }))
      : [toRow(totalsRow, {})];
    const q = this.model.quality;
    const filterDim = filter ? this.dimension(filter.dimension) : undefined;
    return {
      query_id: `workspace:${metric.key}:${dimension ?? "total"}${filter ? `:${filter.dimension}=${filter.value}` : ""}`,
      request: {
        metrics: stats,
        dimensions: dimension ? [dimension] : [],
        tat_definition: metric.key,
        filters: filter ? { [filter.dimension]: [filter.value] } : undefined,
        limit: limit ?? undefined,
        compare_to_target: metric.target !== null,
      },
      metrics: stats.map(metaFor),
      definition: { kind: "tat_definition", code: metric.key, display_name: metric.label, population_label: metric.eligibleLabel, known_limitation: metric.limitations[0] },
      dimensions: dimension ? [{ key: dimension, label: dimLabel! }] : [],
      filters_applied: filter ? [{ dimension: filter.dimension, label: filterDim?.label ?? filter.dimension, values: [{ value: filter.value, label: groupLabel(filter.dimension, filter.value) }] }] : [],
      rows,
      totals: dimension ? toRow(totalsRow, {}) : null,
      truncated,
      limitations: metric.limitations.map((text) => ({ source: "workspace", text })),
      quality_context: {
        available: true,
        scope: "metric",
        population: cellFor("workflow_count", metric.population, metric.population),
        eligible: cellFor("workflow_count", metric.eligible, metric.eligible),
        excluded: cellFor("workflow_count", q.sourceRows - metric.eligible, q.sourceRows - metric.eligible),
        exclusion_rate: { value: q.sourceRows ? (q.sourceRows - metric.eligible) / q.sourceRows : 0, n: q.sourceRows, status: "ok", display: fmtShare(q.sourceRows ? (q.sourceRows - metric.eligible) / q.sourceRows : 0) },
        flagged_eligible: cellFor("workflow_count", metric.flagged, metric.flagged),
        scope_note: `Excluded counts every source row not measured for ${metric.label}, including row-level exclusions.`,
      },
    };
  }

  /** Two-dimensional view: a statistic by two dimensions, or record counts by target status. */
  async grid(metricKey: string, d0: string, d1: string | "target_status", stat: StatKey, filter: Filter | null): Promise<Result> {
    const metric = this.metric(metricKey);
    if (!metric.allowedDimensions.includes(d0) || (d1 !== "target_status" && !metric.allowedDimensions.includes(d1))) throw new Error("Dimension not available");
    if (d1 === "target_status" && metric.target === null) throw new Error("No target configured");
    const g1 = d1 === "target_status" ? `CASE WHEN minutes <= ? THEN 'within_target' ELSE 'outside_target' END` : dimExpr(d1);
    const s = d1 === "target_status" ? "workflow_count" : stat;
    const fw = filter ? ` AND ${dimExpr(filter.dimension)} = ?` : "";
    const params = [...(d1 === "target_status" ? [metric.target] : []), metric.key, ...(filter ? [filter.value] : [])];
    let rows = await this.db.rows(
      `SELECT ${dimExpr(d0)} AS g0, ${g1} AS g1, count(*) AS workflow_count${s !== "workflow_count" ? `, ${SQL[s]} AS v` : ""}
       FROM ws_turnaround_times WHERE metric = ?${fw} GROUP BY g0, g1`,
      params,
    );
    const order = sortRows(d0, (await this.db.rows(`SELECT ${dimExpr(d0)} AS g, count(*) AS workflow_count FROM ws_turnaround_times WHERE metric = ?${fw} GROUP BY g ORDER BY workflow_count DESC, g`, [metric.key, ...(filter ? [filter.value] : [])])).slice(0, 15)).map((r) => String(r.g));
    rows = rows.filter((r) => order.includes(String(r.g0)));
    const statusLabel = (v: string) => (v === "within_target" ? "Within target" : "Outside target");
    const second = d1 === "target_status" ? ["within_target", "outside_target"] : sortRows(d1, [...new Set(rows.map((r) => String(r.g1)))].map((g) => ({ g }))).map((r) => String(r.g));
    const out: Row[] = [];
    for (const a of order) {
      for (const b of second) {
        const r = rows.find((x) => String(x.g0) === a && String(x.g1) === b);
        const n = r ? Number(r.workflow_count) : 0;
        const value = r ? Number(s === "workflow_count" ? r.workflow_count : r.v) : null;
        out.push({
          dimensions: { [d0]: { value: a, label: groupLabel(d0, a) }, [d1]: { value: b, label: d1 === "target_status" ? statusLabel(b) : groupLabel(d1, b) } },
          values: { [s]: s === "workflow_count" ? { value: n, n, status: "ok", display: fmtCount(n) } : cellFor(s, value, n) },
        });
      }
    }
    const label = (d: string) => (d === "target_status" ? "Target status" : (this.dimension(d)?.label ?? d));
    return {
      query_id: `workspace:${metric.key}:${d0}x${d1}${filter ? `:${filter.dimension}=${filter.value}` : ""}`,
      request: { metrics: [s], dimensions: [d0, d1], tat_definition: metric.key, compare_to_target: d1 === "target_status" },
      metrics: [metaFor(s)],
      definition: { kind: "tat_definition", code: metric.key, display_name: metric.label, population_label: metric.eligibleLabel },
      dimensions: [{ key: d0, label: label(d0) }, { key: d1, label: label(d1) }],
      filters_applied: [],
      rows: out,
      totals: null,
      truncated: false,
      limitations: metric.limitations.map((text) => ({ source: "workspace", text })),
    };
  }

  /** Histogram bands of one metric (whole minutes, a readable band width, the top band open-ended). */
  async distribution(metricKey: string, filter: Filter | null): Promise<Result> {
    const metric = this.metric(metricKey);
    const fp = filter ? [filter.value] : [];
    const fw = filter ? ` AND ${dimExpr(filter.dimension)} = ?` : "";
    const [q] = await this.db.rows(`SELECT quantile_cont(minutes, 0.95) AS p95, min(minutes) AS mn, count(*) AS n FROM ws_turnaround_times WHERE metric = ?${fw}`, [metric.key, ...fp]);
    const p95 = Number(q.p95 ?? 0);
    const steps = [1, 2, 5, 10, 15, 20, 30, 60, 120, 240, 360, 720, 1440, 2880, 10080];
    const width = steps.find((s) => p95 / s <= 14) ?? 10080;
    const bands = Math.max(1, Math.ceil(p95 / width));
    const rows = await this.db.rows(
      `SELECT least(CAST(floor(greatest(minutes, 0) / ?) AS INTEGER), ?) AS b, count(*) AS n FROM ws_turnaround_times WHERE metric = ?${fw} GROUP BY b ORDER BY b`,
      [width, bands, metric.key, ...fp],
    );
    const label = (b: number) => (b >= bands ? `≥ ${fmtCount(bands * width)} min` : `${fmtCount(b * width)}–${fmtCount((b + 1) * width)} min`);
    const all: Row[] = [];
    for (let b = 0; b <= bands; b++) {
      const r = rows.find((x) => Number(x.b) === b);
      const n = r ? Number(r.n) : 0;
      if (b === bands && n === 0) continue;
      all.push({ dimensions: { tat_band: { value: String(b), label: label(b) } }, values: { workflow_count: { value: n, n, status: "ok", display: fmtCount(n) } } });
    }
    return {
      query_id: `workspace:${metric.key}:distribution${filter ? `:${filter.dimension}=${filter.value}` : ""}`,
      request: { metrics: ["workflow_count"], dimensions: ["tat_band"], tat_definition: metric.key },
      metrics: [metaFor("workflow_count")],
      definition: { kind: "tat_definition", code: metric.key, display_name: metric.label, population_label: metric.eligibleLabel },
      dimensions: [{ key: "tat_band", label: "Turnaround band" }],
      filters_applied: [],
      rows: all,
      totals: null,
      truncated: false,
      limitations: metric.limitations.map((text) => ({ source: "workspace", text })),
    };
  }

  /** First and last start date of a measure, only when the dates were confirmed as real calendar dates. */
  async period(metricKey: string, filter: Filter | null): Promise<{ from: string; to: string } | null> {
    if (!this.model.calendar) return null;
    const fw = filter ? ` AND ${dimExpr(filter.dimension)} = ?` : "";
    const [r] = await this.db.rows(
      `SELECT strftime(min(start_time), '%Y-%m-%d') AS f, strftime(max(start_time), '%Y-%m-%d') AS t FROM ws_turnaround_times WHERE metric = ?${fw}`,
      [this.metric(metricKey).key, ...(filter ? [filter.value] : [])],
    );
    return r && r.f !== null && r.t !== null ? { from: String(r.f), to: String(r.t) } : null;
  }

  /** Stage contribution for the whole file (from the model) or recomputed for a filter. */
  stages(filter: Filter | null): Promise<StageContribution | null> {
    if (!filter) return Promise.resolve(this.model.stages);
    const key = JSON.stringify(filter);
    let hit = this.stageCache.get(key);
    if (!hit) {
      hit = stageContribution(this.db, this.model.metrics, filter);
      hit.catch(() => this.stageCache.delete(key));
      this.stageCache.set(key, hit);
    }
    return hit;
  }

  dispose(): void {
    this.cache.clear();
    this.stageCache.clear();
  }
}

/** Registry-shaped labels for the shared chart, table and evidence components. */
export function workspaceRegistry(base: Registry, model: WorkspaceModel): Registry {
  const metrics: Registry["metrics"] = {};
  for (const [k, s] of Object.entries(STATS)) metrics[k] = { display_name: s.display, description: s.display, type: s.type, unit: s.unit };
  for (const m of model.metrics) {
    for (const [k, s] of Object.entries(STATS)) metrics[`${m.key}.${k}`] = { display_name: `${s.display.replace(" TAT", "")} · ${m.label}`, description: m.label, type: s.type, unit: s.unit };
  }
  const dimensions: Registry["dimensions"] = { tat_band: { label: "Turnaround band", description: "" } };
  for (const d of model.dimensions) dimensions[d.key] = { label: d.label, description: "" };
  return { ...base, metrics, dimensions, targets: [] };
}
