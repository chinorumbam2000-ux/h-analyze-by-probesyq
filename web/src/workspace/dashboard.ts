// The generated workspace dashboard. Visuals are chosen from the confirmed workflow, the
// measurable metrics, the mapped dimensions, data quality and whether a target exists: not
// from column types. A chart that the data cannot support is not drawn.
import type { Cell, Result, Row, Visual } from "../data/types";
import type { ResolvedVisual } from "../lib/filters";
import type { Filter, StatKey } from "./analytics";
import { BOX_STATS, DETAIL_STATS, MIN_N, UNSTABLE_MARK, WorkspaceAnalytics, cellFor } from "./analytics";
import { fmtCount, fmtShare } from "./format";
import { MIN_PATHS_FOR_BOTTLENECK } from "./model";
import type { StageContribution, WorkspaceDimension, WorkspaceMetric } from "./model";
import { WORKFLOWS } from "./semantics";

export interface DashCard {
  id: string;
  views: ResolvedVisual[];
  labels?: string[];
  /** A click on a category filters the analysis by the view's own dimension. */
  clickToFilter: boolean;
  wide?: boolean;
}

export interface KpiTile {
  key: string;
  label: string;
  cell: Cell;
  detail: string;
  status?: { status: string; label: string; threshold: number } | null;
}

export interface WorkspaceDashboard {
  metric: WorkspaceMetric;
  filter: Filter | null;
  kpis: KpiTile[];
  sections: { id: string; label: string; cards: DashCard[] }[];
  totals: Result;
  stages: StageContribution | null;
}

const FILTERED = "Recomputed locally for the selected value.";
const HIGHLIGHT = "This chart shows every group of the filter; the selected one is highlighted.";

function unstableNote(results: Result[]): string | null {
  const flagged = results.some((r) => r.rows.some((row) => Object.values(row.values).some((c) => c.status === "below_display_min_n")));
  return flagged ? `${UNSTABLE_MARK} Fewer records than the display minimum (${MIN_N.median} for medians and means, ${MIN_N.tail} for P90): treat as unstable.` : null;
}

function visual(key: string, kind: string, title: string, question: string, why: string, result: Result, note: string | null = null): Visual {
  return { key, title, visual: kind, question, why, note: note ?? unstableNote([result]), result };
}

/** Groupable dimensions: mapped categories with at least two groups. */
export function groupable(a: WorkspaceAnalytics, metric: WorkspaceMetric): WorkspaceDimension[] {
  return a.model.dimensions.filter((d) => !d.derived && metric.allowedDimensions.includes(d.key) && d.values.length >= 2);
}

function sortByValue(result: Result, stat: StatKey, dir: "desc" | "asc"): Result {
  const v = (r: Row) => r.values[stat]?.value ?? null;
  const rows = [...result.rows].filter((r) => v(r) !== null).sort((x, y) => (dir === "desc" ? v(y)! - v(x)! : v(x)! - v(y)!));
  return { ...result, rows };
}

/** Box plots draw P10–P90 whiskers only for groups with enough records; smaller groups stay in the table. */
function boxReady(result: Result): Result {
  return {
    ...result,
    rows: result.rows.map((r) => {
      const n = r.values.workflow_count?.value ?? 0;
      if (n >= MIN_N.tail) return r;
      const values = { ...r.values };
      for (const k of ["tat_p10_minutes", "tat_p90_minutes"]) values[k] = { value: null, n, status: "no_data", display: `n < ${MIN_N.tail}` };
      return { ...r, values };
    }),
  };
}

export function stageResult(st: StageContribution, metric: string): Result {
  const rows: Row[] = st.stages.map((s, i) => ({
    dimensions: { stage: { value: s.metric, label: s.label } },
    values: {
      stage_mean_minutes: cellFor("tat_mean_minutes", s.meanMinutes, st.completePaths),
      stage_median_minutes: cellFor("tat_median_minutes", s.medianMinutes, st.completePaths),
      stage_share_of_path_time: { value: s.share, n: st.completePaths, status: "ok", display: fmtShare(s.share) },
      ...(i === 0 ? { complete_path_volume: { value: st.completePaths, n: st.completePaths, status: "ok", display: fmtCount(st.completePaths) } } : {}),
    },
  }));
  const meta = (key: string, display: string, unit: string, type: string) => ({ key, display_name: display, type, unit, description: display, aggregation: "workspace", quantile: null, min_n_display: 0, disclosure: "workspace", target_comparable: false });
  return {
    query_id: `workspace:stages:${metric}`,
    request: { metrics: ["stage_mean_minutes", "stage_median_minutes", "stage_share_of_path_time", "complete_path_volume"], dimensions: ["stage"] },
    metrics: [
      meta("stage_mean_minutes", "Mean stage time", "minutes", "distribution"),
      meta("stage_median_minutes", "Median stage time", "minutes", "distribution"),
      meta("stage_share_of_path_time", "Share of path time", "share", "rate"),
    ],
    definition: null,
    dimensions: [{ key: "stage", label: "Stage" }],
    filters_applied: [],
    rows,
    totals: null,
    truncated: false,
    limitations: [
      { source: "workspace", text: "Only complete paths (every consecutive stage measurable and in order) are included." },
      { source: "workspace", text: "Shares are time-weighted (each stage's total time over all path time); stage means add up, medians do not." },
    ],
  };
}

export function bottleneck(st: StageContribution | null): { label: string; share: number; paths: number } | null {
  if (!st || st.stages.length < 2 || st.completePaths < MIN_PATHS_FOR_BOTTLENECK) return null;
  const top = [...st.stages].sort((a, b) => b.share - a.share)[0];
  return { label: top.label, share: top.share, paths: st.completePaths };
}

export async function buildDashboard(a: WorkspaceAnalytics, metricKey: string, filter: Filter | null): Promise<WorkspaceDashboard> {
  const metric = a.metric(metricKey);
  const wf = WORKFLOWS[metric.workflow];
  const model = a.model;
  const unfiltered = await a.query(metric.key, null, null);
  const totals = filter ? await a.query(metric.key, null, filter) : unfiltered;
  const row = totals.rows[0];
  const stages = await a.stages(filter);
  const neck = bottleneck(stages);

  // ---- headline figures
  const kpis: KpiTile[] = [];
  const n = row.values.workflow_count;
  kpis.push({
    key: "records",
    label: `${wf.unitPlural[0].toUpperCase()}${wf.unitPlural.slice(1)} analyzed`,
    cell: n,
    detail: filter ? `with the filter applied · ${fmtCount(metric.eligible)} in the whole file` : `measured for ${metric.label} · ${fmtCount(model.quality.sourceRows)} source rows`,
  });
  const med = row.values.tat_median_minutes;
  const t = row.target?.tat_median_minutes ?? null;
  kpis.push({
    key: "median",
    label: `Median ${metric.label}`,
    cell: med,
    detail: `n = ${fmtCount(n.value ?? 0)}`,
    status: t?.status ? { status: t.status, label: t.status_label ?? "", threshold: t.threshold! } : null,
  });
  kpis.push({ key: "p90", label: `P90 ${metric.label}`, cell: row.values.tat_p90_minutes, detail: "90% of measured records finished within this time" });
  if (metric.target !== null && row.values.within_target_share) {
    kpis.push({ key: "within", label: "Within user-provided target", cell: row.values.within_target_share, detail: `share of records at or under ${fmtCount(metric.target)} min` });
  }
  const q = model.quality;
  kpis.push({
    key: "flagged",
    label: "Flagged for review",
    cell: { value: q.flagged, n: q.sourceRows, status: "ok", display: fmtCount(q.flagged) },
    detail: `${fmtShare(q.sourceRows ? q.flagged / q.sourceRows : 0)} of source rows · ${fmtCount(q.excluded)} excluded (whole file)`,
  });
  if (neck) {
    kpis.push({
      key: "bottleneck",
      label: "Largest share of measured time",
      cell: { value: neck.share, n: neck.paths, status: "ok", display: fmtShare(neck.share) },
      detail: `${neck.label} · ${fmtCount(neck.paths)} complete paths`,
    });
  }

  const resolve = (v: Visual, dim: string | null): ResolvedVisual => {
    if (!filter) return { visual: v, mode: null, reason: null, highlight: null };
    if (dim && dim === filter.dimension) return { visual: v, mode: "highlight", reason: HIGHLIGHT, highlight: filter };
    return { visual: v, mode: "sliced", reason: FILTERED, highlight: null };
  };
  const forDim = async (d: string, stats: StatKey[], limit?: number) => {
    const f = filter && filter.dimension === d ? null : filter;
    return a.query(metric.key, d, f, { stats, limit });
  };

  const dims = groupable(a, metric);
  const sections: WorkspaceDashboard["sections"] = [];

  // ---- turnaround by group and ranking
  const groupCards: DashCard[] = [];
  if (dims.length) {
    const views = await Promise.all(
      dims.map(async (d) => {
        const r = await forDim(d.key, ["tat_median_minutes", "tat_p90_minutes", "workflow_count"], 15);
        return resolve(
          visual(`by_${d.key}`, r.rows.length > 6 ? "horizontal_bar" : "column", `${metric.label} by ${d.label.toLowerCase()}`, `How does ${metric.label} differ by ${d.label.toLowerCase()}?`, "Median and P90 for each group, each computed from that group's own records (never from other groups' medians). Click a bar to filter the analysis to that group.", r),
          d.key,
        );
      }),
    );
    groupCards.push({ id: "by_group", views, labels: dims.map((d) => d.label), clickToFilter: true });
    const rankDims = dims.filter((d) => d.values.length >= 3);
    if (rankDims.length) {
      const rv = await Promise.all(
        rankDims.map(async (d) => {
          const r = sortByValue(await forDim(d.key, ["tat_median_minutes", "workflow_count"]), "tat_median_minutes", "desc");
          const top = { ...r, rows: r.rows.slice(0, 10), truncated: r.rows.length > 10 };
          return resolve(
            visual(`rank_${d.key}`, "horizontal_bar", `${d.label} groups ranked by median ${metric.label}`, `Which ${d.label.toLowerCase()} groups have the longest median ${metric.label}?`, "Groups ranked by median turnaround (highest first). Small groups are marked as unstable; a ranking describes this file, not a cause.", top),
            d.key,
          );
        }),
      );
      groupCards.push({ id: "ranking", views: rv, labels: rankDims.map((d) => d.label), clickToFilter: true });
    }
  }
  sections.push({ id: "groups", label: "Performance drivers", cards: groupCards });

  // ---- distribution and variability
  const distCards: DashCard[] = [];
  const hist = await a.distribution(metric.key, filter);
  distCards.push({
    id: "distribution",
    views: [resolve(visual("distribution", "histogram", `Distribution of ${metric.label}`, `How are ${metric.label} values spread?`, "Records per turnaround band; the last band is open-ended so a few very long values do not hide the shape.", hist), null)],
    clickToFilter: false,
  });
  const boxDims = dims.filter((d) => d.values.length <= 12);
  if (boxDims.length) {
    const bv = await Promise.all(
      boxDims.map(async (d) => {
        const r = boxReady(await forDim(d.key, BOX_STATS));
        return resolve(visual(`box_${d.key}`, "box_plot", `Variation in ${metric.label} across ${d.label.toLowerCase()} groups`, `How variable is ${metric.label} within each ${d.label.toLowerCase()} group?`, "Box: P25 to P75 with the median; whiskers: P10 to P90, all from each group's records. Groups with fewer than 30 records have no whiskers.", r), d.key);
      }),
    );
    distCards.push({ id: "variability", views: bv, labels: boxDims.map((d) => d.label), clickToFilter: false });
  }
  const distribution = { id: "distribution", label: "Distribution and variation", cards: distCards };

  // ---- workflow stages (bottlenecks)
  if (stages && stages.stages.length >= 2 && stages.completePaths > 0) {
    const sr = stageResult(stages, metric.key);
    const stageCards: DashCard[] = [
      {
        id: "stages",
        views: [resolve(visual("stages", "stage_bar", "Where workflow time accumulates", "Which workflow stage takes the largest share of measured time?", `Time-weighted share of each consecutive stage over ${fmtCount(stages.completePaths)} complete paths. This shows where time is spent, not why.`, sr, stages.completePaths < MIN_PATHS_FOR_BOTTLENECK ? `Fewer than ${MIN_PATHS_FOR_BOTTLENECK} complete paths: no stage is named as the largest.` : null), null)],
        clickToFilter: false,
      },
      {
        id: "stage_table",
        views: [resolve(visual("stage_table", "table", "Stage detail", "How long does each stage take?", "Median and mean per stage over complete paths; stage means add up to the mean path time.", sr), null)],
        clickToFilter: false,
      },
    ];
    sections.push({ id: "stages", label: "Workflow performance", cards: stageCards });
  }
  sections.push(distribution);

  // ---- patterns: volume vs TAT, target status, time of day, calendar
  const patternCards: DashCard[] = [];
  const scatterDim = [...dims].sort((x, y) => y.values.length - x.values.length).find((d) => d.values.length >= 5);
  if (scatterDim) {
    const r = await forDim(scatterDim.key, ["workflow_count", "tat_median_minutes"]);
    patternCards.push({ id: "scatter", views: [resolve(visual("scatter", "scatter", `Volume and ${metric.label} by ${scatterDim.label}`, `Do busier ${scatterDim.label.toLowerCase()} groups have longer turnaround?`, "One point per group: records (log scale) against median turnaround. A pattern here is an association, not a cause.", r), scatterDim.key)], clickToFilter: false });
  }
  if (metric.target !== null && dims.length) {
    const tv = await Promise.all(dims.map(async (d) => resolve(visual(`target_${d.key}`, "stacked_bar", `${d.label} groups against the user-provided target`, `How many records in each ${d.label.toLowerCase()} group are within the user-provided target?`, `Records at or under the user-provided target of ${fmtCount(metric.target!)} min, and over it. The target is yours; it is not a benchmark.`, await a.grid(metric.key, d.key, "target_status", "workflow_count", filter && filter.dimension === d.key ? null : filter)), d.key)));
    patternCards.push({ id: "target", views: tv, labels: dims.map((d) => d.label), clickToFilter: false });
  }
  const hourVolume = await a.query(metric.key, "hour_of_day", filter, { stats: ["workflow_count"] });
  const hourTat = await a.query(metric.key, "hour_of_day", filter, { stats: ["tat_median_minutes", "workflow_count"] });
  if (hourVolume.rows.length >= 3) {
    patternCards.push({
      id: "hour",
      views: [
        resolve(visual("hour_volume", "column", "Workflow starts by hour of day", "When do measured workflows start?", "Records by the hour their first measured event occurred (time of day only; no dates are used).", hourVolume), null),
        resolve(visual("hour_tat", "column", `Median ${metric.label} by hour of day`, "Does turnaround differ by the hour the workflow started?", "Median per start hour, computed from that hour's records. Hours with few records are marked as unstable.", hourTat), null),
      ],
      labels: ["Volume", "Median TAT"],
      clickToFilter: false,
    });
  }
  if (model.calendar) {
    const week = await a.query(metric.key, "week", filter, { stats: ["tat_median_minutes", "tat_p90_minutes", "workflow_count"] });
    const month = await a.query(metric.key, "month", filter, { stats: ["tat_median_minutes", "tat_p90_minutes", "workflow_count"] });
    const heat = await a.grid(metric.key, "day_of_week", "hour_of_day", "tat_median_minutes", filter);
    patternCards.push({
      id: "calendar",
      views: [
        ...(week.rows.length >= 2 ? [resolve(visual("trend_week", week.rows.length > 6 ? "horizontal_bar" : "column", `${metric.label} by week`, "How has turnaround changed week by week?", "Median and P90 per calendar week of the start event. Enabled because you confirmed these are real operational dates.", week), null)] : []),
        ...(month.rows.length >= 2 ? [resolve(visual("trend_month", "column", `${metric.label} by month`, "How has turnaround changed month by month?", "Median and P90 per calendar month of the start event.", month), null)] : []),
        resolve(visual("heatmap", "heatmap", "Median by day of week and hour", "When in the week is turnaround longest?", "Median turnaround for each weekday and start hour. Cells with few records are marked as unstable.", heat), null),
      ],
      labels: [...(week.rows.length >= 2 ? ["Weekly"] : []), ...(month.rows.length >= 2 ? ["Monthly"] : []), "Weekday × hour"],
      clickToFilter: false,
      wide: true,
    });
  }
  if (patternCards.length) sections.push({ id: "patterns", label: "Volume, target and time patterns", cards: patternCards });

  // ---- detail table
  if (dims.length) {
    const dv = await Promise.all(dims.map(async (d) => resolve(visual(`detail_${d.key}`, "table", `Detail by ${d.label}`, `What are the full statistics for each ${d.label.toLowerCase()} group?`, "Records, median, mean, P90, minimum and maximum, each computed from the group's own records.", await forDim(d.key, DETAIL_STATS, 50)), d.key)));
    sections.push({ id: "detail", label: "Detail tables", cards: [{ id: "detail", views: dv, labels: dims.map((d) => d.label), clickToFilter: false, wide: true }] });
  }
  return { metric, filter, kpis, sections, totals, stages };
}

