// Executive interpretation (ADR-012): deterministic, rule-based statements about ONE displayed
// visual, built only from that visual's result object (the same object its chart, table and
// Ask H-Analyze evidence read). No language model, no free text, no independent data path.
//
// Every number in a statement is a Num: either a cell of the result (its own display string) or a
// value derived from cells (difference, percentage, ratio, share points, sum, complement) that
// records its inputs, so tests can trace and recompute each number in the text.
import type { Cell, MetricMeta, Result, Row, Visual } from "../data/types";
import { fmtCount, fmtMinutes, fmtShare } from "../workspace/format";
import { INTERPRETATION, MIN_COMPLETE_PATHS, UNSPECIFIED_GROUPS } from "./contract";
import type { Reliability } from "./reliability";

// ------------------------------------------------------------------------------- statements
export type NumSource =
  | { kind: "cell"; query_id: string; metric: string; group: string | null }
  | { kind: "derived"; op: "absolute_difference" | "percentage_difference" | "ratio" | "share_points" | "sum" | "complement" | "absolute"; inputs: number[] };

export interface Num {
  value: number;
  display: string;
  unit: "minutes" | "share" | "count" | "percent" | "ratio" | "points";
  source: NumSource;
}

export interface Label {
  label: string;
}

export interface Statement {
  text: string;
  numbers: Num[];
  labels: string[];
}

const isNum = (x: unknown): x is Num => typeof x === "object" && x !== null && "display" in x && "source" in x;
const isLabel = (x: unknown): x is Label => typeof x === "object" && x !== null && "label" in x && !("display" in x);

/** Build a statement from fixed words, data labels and evidence numbers. */
export function say(strings: TemplateStringsArray, ...parts: (Num | Label | string)[]): Statement {
  let text = strings[0];
  const numbers: Num[] = [];
  const labels: string[] = [];
  parts.forEach((p, i) => {
    if (isNum(p)) {
      numbers.push(p);
      text += p.display;
    } else if (isLabel(p)) {
      labels.push(p.label);
      text += p.label;
    } else text += p;
    text += strings[i + 1];
  });
  return { text, numbers, labels };
}

export function join(...st: (Statement | null)[]): Statement {
  const s = st.filter((x): x is Statement => !!x);
  return { text: s.map((x) => x.text).join(" "), numbers: s.flatMap((x) => x.numbers), labels: s.flatMap((x) => x.labels) };
}

export const L = (label: string): Label => ({ label });

function unitOf(meta: MetricMeta | undefined): Num["unit"] {
  if (!meta) return "count";
  if (meta.unit === "minutes") return "minutes";
  if (meta.unit === "share") return "share";
  return "count";
}

function fmt(value: number, unit: Num["unit"]): string {
  switch (unit) {
    case "minutes":
      return fmtMinutes(value);
    case "share":
      return fmtShare(value);
    case "percent":
      return `${value.toFixed(1)}%`;
    case "ratio":
      return `${value.toFixed(1)} times`;
    case "points":
      return `${value.toFixed(1)} percentage points`;
    default:
      return fmtCount(value);
  }
}

/** A number taken from a result cell: its own display string. */
export function cellNum(cell: Cell, meta: MetricMeta | undefined, queryId: string, group: string | null): Num {
  const unit = unitOf(meta);
  return { value: cell.value!, display: cell.display.replace(/†$/, ""), unit, source: { kind: "cell", query_id: queryId, metric: meta?.key ?? "", group } };
}

export function countNum(n: number, queryId: string, metric: string, group: string | null): Num {
  return { value: n, display: fmtCount(n), unit: "count", source: { kind: "cell", query_id: queryId, metric, group } };
}

export function derived(op: Extract<NumSource, { kind: "derived" }>["op"], inputs: number[], unit: Num["unit"]): Num {
  let value: number;
  switch (op) {
    case "absolute_difference":
      value = inputs[0] - inputs[1];
      break;
    case "percentage_difference":
      value = ((inputs[0] - inputs[1]) / inputs[1]) * 100;
      break;
    case "ratio":
      value = inputs[0] / inputs[1];
      break;
    case "share_points":
      value = (inputs[0] - inputs[1]) * 100;
      break;
    case "sum":
      value = inputs.reduce((k, x) => k + x, 0);
      break;
    case "complement":
      value = 1 - inputs[0];
      break;
    case "absolute":
      value = Math.abs(inputs[0]);
      break;
  }
  return { value, display: fmt(value, unit), unit, source: { kind: "derived", op, inputs } };
}

// ------------------------------------------------------------------------------- interpretation
export type Kind = "comparison" | "ranking" | "distribution" | "variation" | "target" | "bottleneck" | "two_way" | "scatter" | "volume";
export type DecisionCategory = "investigate" | "compare" | "monitor" | "validate" | "review_workflow" | "review_resource_process_data";
export type LimitationCategory = "association_not_cause" | "small_groups" | "public_sample" | "target_provenance" | "complete_paths_only" | "time_weighted" | "none";

export interface Facts {
  direction?: "higher" | "similar" | "single" | "none";
  stat?: string;
  high?: string;
  low?: string;
  second?: string | null;
  high_value?: number;
  low_value?: number;
  absolute_difference?: number;
  percentage_difference?: number | null;
  eligible_groups?: number;
  excluded_groups?: number;
  upper_tail?: boolean;
  median?: number | null;
  p90?: number | null;
  top_stage?: string | null;
  top_share?: number;
  next_stage?: string | null;
  paths?: number;
  within?: number | null;
  outside_count?: number;
  status?: string | null;
}

export interface Interpretation {
  chart_id: string;
  kind: Kind;
  metric: string;
  measure: string;
  filters: { dimension: string; label: string; value: string }[];
  comparison: string | null;
  finding: Statement;
  operational_meaning: Statement | null;
  decision_consideration: Statement | null;
  sample_size: number | null;
  data_reliability: Reliability | null;
  limitations: string[];
  evidence_query_ids: string[];
  facts: Facts;
  decision_category: DecisionCategory;
  limitation_category: LimitationCategory;
}

export interface InterpretContext {
  tier: "public" | "workspace";
  /** "user-provided target" (workspace) or "illustrative target" (published). */
  targetName: string;
  /** Plural of one analysed record ("tests", "encounters", "workflows"). */
  unitPlural: string;
  reliability: Reliability | null;
  /** Headline row of the same measure under the same filter (median, P90, within-target share). */
  totals?: { row: Row; queryId: string; metrics: MetricMeta[] } | null;
  calendarConfirmed?: boolean;
}

// ------------------------------------------------------------------------------- helpers
const STAT_WORD: Record<string, string> = {
  tat_median_minutes: "median",
  tat_mean_minutes: "mean",
  tat_p90_minutes: "P90",
  stage_mean_minutes: "mean",
  stage_median_minutes: "median",
};
const MINUTES_PRIORITY = ["tat_median_minutes", "stage_median_minutes", "tat_mean_minutes", "stage_mean_minutes", "tat_p90_minutes"];

const UNSPECIFIED = new Set(UNSPECIFIED_GROUPS.map((g) => g.toUpperCase()));

/** A group that is not a real category (contract: interpretation.unspecified_groups). */
export function isUnspecified(v: string | number | null): boolean {
  return v === null || UNSPECIFIED.has(String(v).toUpperCase());
}

function displayable(cell: Cell | undefined): cell is Cell {
  return !!cell && cell.value !== null && cell.status === "ok";
}

function nOf(row: Row, stat: string): number {
  const c = row.values[stat];
  return c?.n ?? 0;
}

export interface Group {
  key: string;
  label: string;
  value: number;
  n: number;
  row: Row;
}

/** Rank-eligible groups, highest first; ties: larger n, then key (contract: group_ranking). */
export function rankGroups(rows: Row[], dim: string, stat: string): { groups: Group[]; excluded: number } {
  const groups: Group[] = [];
  let excluded = 0;
  for (const row of rows) {
    const d = row.dimensions[dim];
    if (!d || isUnspecified(d.value) || isUnspecified(d.label)) continue;
    const cell = row.values[stat];
    if (!displayable(cell)) {
      excluded++;
      continue;
    }
    groups.push({ key: String(d.value), label: d.label, value: cell.value!, n: nOf(row, stat), row });
  }
  groups.sort((a, b) => b.value - a.value || b.n - a.n || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { groups, excluded };
}

function metaOf(result: Result, key: string): MetricMeta | undefined {
  return result.metrics.find((m) => m.key === key);
}

function primaryStat(result: Result): string | null {
  const keys = result.request.metrics;
  const minutes = MINUTES_PRIORITY.find((k) => keys.includes(k));
  // Otherwise the chart's first requested statistic (a count chart stays a count chart even when
  // the workspace adds the within-target share to every result).
  return minutes ?? keys[0] ?? null;
}

function statWord(stat: string, meta: MetricMeta | undefined): string {
  return STAT_WORD[stat] ?? (meta ? meta.display_name.replace(/ TAT$/, "").toLowerCase() : stat);
}

function measureName(result: Result): string {
  return result.definition?.display_name ?? "";
}

/** "median ED length of stay" (or just "median" for a chart of several measures). */
function phrase(sw: string, measure: string): string {
  return measure ? `${sw} ${measure}` : sw;
}

function filterText(result: Result): string {
  const f = result.filters_applied?.[0];
  return f ? ` with ${f.label} = ${f.values.map((v) => v.label).join(", ")}` : "";
}

function baseLimitations(ctx: InterpretContext, excluded: number): string[] {
  const out: string[] = [];
  if (excluded > 0) out.push(`${fmtCount(excluded)} group${excluded === 1 ? " is" : "s are"} withheld or below the display minimum and ${excluded === 1 ? "is" : "are"} not described.`);
  if (ctx.tier === "public") out.push("Describes the public MIMIC-IV demo sample, not hospital-wide performance.");
  return out;
}

function reliabilityConsideration(ctx: InterpretContext): Statement | null {
  if (ctx.reliability?.level !== "limited") return null;
  return say`Validate the underlying data before using this result for decisions: data reliability is limited.`;
}

// ------------------------------------------------------------------------------- rules
interface RuleInput {
  visual: Visual;
  result: Result;
  ctx: InterpretContext;
}

function comparisonRule({ result, ctx }: RuleInput, ranking: boolean): Partial<Interpretation> | null {
  const dim = result.dimensions[0]?.key;
  const stat = primaryStat(result);
  if (!dim || !stat) return null;
  const meta = metaOf(result, stat);
  const unit = unitOf(meta);
  const { groups, excluded } = rankGroups(result.rows, dim, stat);
  const dimLabel = result.dimensions[0].label.toLowerCase();
  const sw = statWord(stat, meta);
  const what = phrase(sw, measureName(result));
  const where = filterText(result);
  const n = (g: Group) => countNum(g.n, result.query_id, `${stat}.n`, g.key);
  const v = (g: Group) => cellNum(g.row.values[stat], meta, result.query_id, g.key);
  const measures = dim === "measure";
  const lims = [
    ...baseLimitations(ctx, excluded),
    measures ? "Each bar is a different measure with its own eligible population." : "Each group's statistic is computed from that group's own records. A difference between groups is an association, not a cause.",
  ];
  if (result.truncated) lims.push("Only the groups shown in the chart are compared.");
  if (groups.length === 0) {
    return {
      finding: say`No ${L(dimLabel)} group meets the display minimum for the ${L(what)}${where}.`,
      facts: { direction: "none", stat, eligible_groups: 0, excluded_groups: excluded },
      limitations: lims,
      decision_consideration: say`Validate whether more records are available before comparing groups.`,
      decision_category: "validate",
      limitation_category: "small_groups",
    };
  }
  if (groups.length === 1) {
    const g = groups[0];
    return {
      finding: say`Only ${L(g.label)} meets the display minimum: ${L(what)} ${v(g)} (n = ${n(g)})${where}.`,
      facts: { direction: "single", stat, high: g.key, low: g.key, high_value: g.value, low_value: g.value, eligible_groups: 1, excluded_groups: excluded },
      limitations: lims,
      decision_consideration: say`Monitor this measure as more records become available; one group cannot be compared.`,
      decision_category: "monitor",
      limitation_category: "small_groups",
      sample_size: g.n,
    };
  }
  const hi = groups[0];
  const lo = groups[groups.length - 1];
  const second = groups[1];
  const absDiff = derived("absolute_difference", [hi.value, lo.value], unit === "share" ? "points" : unit);
  if (unit === "share") {
    absDiff.value = (hi.value - lo.value) * 100;
    absDiff.display = fmt(absDiff.value, "points");
    absDiff.source = { kind: "derived", op: "share_points", inputs: [hi.value, lo.value] };
  }
  const pct = lo.value === 0 || unit === "share" ? null : derived("percentage_difference", [hi.value, lo.value], "percent");
  const rel = lo.value === 0 ? null : (hi.value - lo.value) / lo.value;
  const similar = hi.value === lo.value || (rel !== null && rel < INTERPRETATION.similar_relative_difference_below);
  const facts: Facts = {
    direction: similar ? "similar" : "higher",
    stat,
    high: hi.key,
    low: lo.key,
    second: second.key,
    high_value: hi.value,
    low_value: lo.value,
    absolute_difference: hi.value - lo.value,
    percentage_difference: pct ? pct.value : null,
    eligible_groups: groups.length,
    excluded_groups: excluded,
  };
  const k = countNum(groups.length, result.query_id, "groups", null);
  let finding: Statement;
  if (similar) {
    finding = say`The ${L(what)} is similar across the ${k} ${L(dimLabel)} groups that meet the display minimum${where}: from ${v(lo)} (${L(lo.label)}) to ${v(hi)} (${L(hi.label)}).`;
  } else if (ranking) {
    finding = join(
      say`${L(hi.label)} has the highest ${L(what)}${where}: ${v(hi)} (n = ${n(hi)}), followed by ${L(second.label)} at ${v(second)} (n = ${n(second)}).`,
      pct ? say`The largest observed difference, between ${L(hi.label)} and ${L(lo.label)} (${v(lo)}), is ${absDiff} (${pct} higher).` : say`The largest observed difference, between ${L(hi.label)} and ${L(lo.label)} (${v(lo)}), is ${absDiff}.`,
    );
  } else {
    finding = join(
      say`${L(hi.label)} has the highest ${L(what)}${where}: ${v(hi)} (n = ${n(hi)}), compared with ${v(lo)} for ${L(lo.label)} (n = ${n(lo)}), the lowest of ${k} groups.`,
      pct ? say`The largest observed difference is ${absDiff} (${pct} higher).` : say`The largest observed difference is ${absDiff}.`,
    );
  }
  let meaning: Statement | null = null;
  if (measures) meaning = null;
  else if (stat.endsWith("median_minutes") && !similar) meaning = say`Half of ${L(hi.label)} ${L(ctx.unitPlural)} took longer than ${v(hi)}; for ${L(lo.label)}, half took longer than ${v(lo)}.`;
  else if (stat.endsWith("mean_minutes") && !similar) meaning = say`On average, ${L(hi.label)} ${L(ctx.unitPlural)} took ${v(hi)}, compared with ${v(lo)} for ${L(lo.label)}.`;
  // Target status of the plotted statistic, when the result carries it.
  const statuses = groups.map((g) => g.row.target?.[stat]?.status).filter((s): s is string => !!s && s !== "no_target");
  if (statuses.length === groups.length && statuses.length > 0) {
    const within = statuses.filter((s) => s === "within_target").length;
    const t = say`${countNum(within, result.query_id, "target.status", null)} of ${k} groups ${L(within === 1 ? "has" : "have")} a ${sw} within the ${L(ctx.targetName)}.`;
    meaning = meaning ? join(meaning, t) : t;
    lims.push(targetProvenance(ctx));
  }
  const decision = measures
    ? say`Review ${L(hi.label)} first; it has the highest ${L(sw)} of the measures shown.`
    : similar
    ? say`Monitor this measure; no ${L(dimLabel)} group stands out on the ${sw}.`
    : ranking
      ? say`Review the ${L(hi.label)} workflow with its process owners and confirm its records are complete before acting on the ranking.`
      : say`Investigate the workflow differences between ${L(hi.label)} and ${L(lo.label)}, and check whether case mix or record completeness explains the gap.`;
  return {
    finding,
    operational_meaning: meaning,
    decision_consideration: decision,
    decision_category: measures ? "review_workflow" : similar ? "monitor" : ranking ? "review_workflow" : "investigate",
    limitation_category: measures ? "none" : excluded > 0 ? "small_groups" : "association_not_cause",
    facts,
    limitations: lims,
    sample_size: groups.reduce((s, g) => s + g.n, 0),
    comparison: `by ${dimLabel}`,
    metric: stat,
  };
}

function targetProvenance(ctx: InterpretContext): string {
  return ctx.tier === "workspace"
    ? "User-provided target: entered by you for this analysis; it is not a benchmark."
    : "Illustrative target for the public sample: not a clinical, regulatory or hospital standard.";
}

function totalsCell(ctx: InterpretContext, keys: string[]): { cell: Cell; meta: MetricMeta | undefined; key: string } | null {
  if (!ctx.totals) return null;
  for (const key of keys) {
    const cell = ctx.totals.row.values[key];
    if (displayable(cell)) return { cell, meta: ctx.totals.metrics.find((m) => m.key === key), key };
  }
  return null;
}

function tailStatement(ctx: InterpretContext): { st: Statement; facts: Facts } | null {
  const med = totalsCell(ctx, ["tat_median_minutes"]);
  const p90 = totalsCell(ctx, ["tat_p90_minutes"]);
  if (!med || !p90 || !ctx.totals) return null;
  const qid = ctx.totals.queryId;
  const m = cellNum(med.cell, med.meta, qid, null);
  const p = cellNum(p90.cell, p90.meta, qid, null);
  const tail = med.cell.value! > 0 && p90.cell.value! / med.cell.value! >= INTERPRETATION.upper_tail_ratio_from;
  const facts: Facts = { upper_tail: tail, median: med.cell.value, p90: p90.cell.value };
  if (tail) return { st: say`The upper tail extends substantially beyond the median: P90 is ${p} compared with a median of ${m} (${derived("ratio", [p90.cell.value!, med.cell.value!], "ratio")} the median).`, facts };
  return { st: say`P90 is ${p} and the median is ${m}.`, facts };
}

function distributionRule({ result, ctx }: RuleInput): Partial<Interpretation> | null {
  const dim = result.dimensions[0]?.key;
  const stat = result.request.metrics[0];
  if (!dim || !stat) return null;
  const meta = metaOf(result, stat);
  const bands = result.rows.filter((r) => displayable(r.values[stat]));
  const tail = tailStatement(ctx);
  const parts: Statement[] = [];
  if (tail) parts.push(tail.st);
  if (bands.length) {
    const top = [...bands].sort((a, b) => b.values[stat].value! - a.values[stat].value!)[0];
    parts.push(say`The ${L(top.dimensions[dim].label)} band holds the most ${L(ctx.unitPlural)} (${cellNum(top.values[stat], meta, result.query_id, String(top.dimensions[dim].value))}).`);
  }
  if (!parts.length) return null;
  const p90 = totalsCell(ctx, ["tat_p90_minutes"]);
  return {
    finding: join(...parts),
    operational_meaning: p90 && ctx.totals ? say`One in ten ${L(ctx.unitPlural)} took longer than ${cellNum(p90.cell, p90.meta, ctx.totals.queryId, null)}.` : null,
    decision_consideration: tail?.facts.upper_tail
      ? say`Investigate the longest ${L(ctx.unitPlural)} (above the P90) to see whether they share a step, category or time of day.`
      : say`Monitor the spread of ${L(ctx.unitPlural)} alongside the median.`,
    decision_category: tail?.facts.upper_tail ? "investigate" : "monitor",
    limitation_category: "none",
    facts: tail?.facts ?? { upper_tail: false },
    limitations: [...baseLimitations(ctx, 0), "Long durations are kept in every statistic and flagged for review; removing them would understate the tail."],
    evidence_query_ids: ctx.totals ? [result.query_id, ctx.totals.queryId] : [result.query_id],
  };
}

function variationRule({ result, ctx }: RuleInput): Partial<Interpretation> | null {
  const dim = result.dimensions[0]?.key;
  if (!dim) return null;
  const p25m = metaOf(result, "tat_p25_minutes");
  const p75m = metaOf(result, "tat_p75_minutes");
  const groups = result.rows
    .filter((r) => !isUnspecified(r.dimensions[dim].value) && displayable(r.values.tat_p25_minutes) && displayable(r.values.tat_p75_minutes))
    .map((r) => ({ r, iqr: r.values.tat_p75_minutes.value! - r.values.tat_p25_minutes.value!, key: String(r.dimensions[dim].value) }))
    .sort((a, b) => b.iqr - a.iqr || nOf(b.r, "tat_p25_minutes") - nOf(a.r, "tat_p25_minutes") || (a.key < b.key ? -1 : 1));
  if (!groups.length) return null;
  const w = groups[0];
  const q = (g: (typeof groups)[0], k: string, m: MetricMeta | undefined) => cellNum(g.r.values[k], m, result.query_id, g.key);
  const parts = [say`Variation is widest in ${L(w.r.dimensions[dim].label)}: the middle half of its ${L(ctx.unitPlural)} took between ${q(w, "tat_p25_minutes", p25m)} and ${q(w, "tat_p75_minutes", p75m)}.`];
  if (groups.length > 1) {
    const nar = groups[groups.length - 1];
    parts.push(say`It is narrowest in ${L(nar.r.dimensions[dim].label)} (${q(nar, "tat_p25_minutes", p25m)} to ${q(nar, "tat_p75_minutes", p75m)}).`);
  }
  return {
    finding: join(...parts),
    operational_meaning: null,
    decision_consideration: say`Investigate what makes ${L(w.r.dimensions[dim].label)} ${L(ctx.unitPlural)} vary more before setting expectations for that group.`,
    decision_category: "investigate",
    limitation_category: "association_not_cause",
    facts: { high: w.key, low: groups[groups.length - 1].key, eligible_groups: groups.length },
    limitations: [...baseLimitations(ctx, result.rows.length - groups.length), "Boxes show P25 to P75 and whiskers P10 to P90, each from the group's own records."],
    comparison: `by ${result.dimensions[0].label.toLowerCase()}`,
  };
}

function targetRule({ result, ctx }: RuleInput): Partial<Interpretation> | null {
  const sdim = result.dimensions.find((d) => d.key === "target_status")?.key;
  const gdim = result.dimensions.find((d) => d.key !== "target_status")?.key;
  if (!sdim) return null;
  const stat = result.request.metrics[0];
  const meta = metaOf(result, stat);
  const parts: Statement[] = [];
  const facts: Facts = {};
  const within = totalsCell(ctx, ["within_target_share", "tat_within_target_rate"]);
  const threshold = ctx.totals?.row.target?.tat_median_minutes?.threshold ?? null;
  if (within && ctx.totals) {
    const w = cellNum(within.cell, within.meta, ctx.totals.queryId, null);
    facts.within = within.cell.value;
    parts.push(
      threshold !== null
        ? say`${w} of eligible ${L(ctx.unitPlural)} are within the ${L(ctx.targetName)} of ${{ value: threshold, display: fmtMinutes(threshold), unit: "minutes", source: { kind: "cell", query_id: ctx.totals.queryId, metric: "target.threshold", group: null } } as Num}.`
        : say`${w} of eligible ${L(ctx.unitPlural)} are within the ${L(ctx.targetName)}.`,
    );
    const status = ctx.totals.row.target?.tat_median_minutes;
    if (status?.status && status.gap !== null && status.gap !== undefined) {
      facts.status = status.status;
      const gap = derived("absolute", [status.gap], "minutes");
      parts.push(status.gap > 0 ? say`The median is ${gap} above the target.` : status.gap < 0 ? say`The median is ${gap} below the target.` : say`The median equals the target.`);
    }
  }
  if (gdim) {
    // Group with the most records outside the target.
    const outside = result.rows.filter((r) => r.dimensions[sdim].value === "outside_target" && displayable(r.values[stat]) && !isUnspecified(r.dimensions[gdim].value));
    const top = outside.sort((a, b) => b.values[stat].value! - a.values[stat].value! || (String(a.dimensions[gdim].value) < String(b.dimensions[gdim].value) ? -1 : 1))[0];
    if (top && top.values[stat].value! > 0) {
      const g = String(top.dimensions[gdim].value);
      facts.outside_count = top.values[stat].value!;
      facts.high = g;
      const cellKey = result.dimensions.map((d) => String(top.dimensions[d.key].value)).join("|");
      parts.push(say`${L(top.dimensions[gdim].label)} has the most ${L(ctx.unitPlural)} outside the target: ${cellNum(top.values[stat], meta, result.query_id, cellKey)}.`);
    }
  } else {
    const by = (s: string) => result.rows.find((r) => r.dimensions[sdim].value === s);
    const cells = ["within_target", "approaching_target", "outside_target"].map((s) => ({ s, r: by(s) })).filter((x) => x.r && displayable(x.r.values[stat]));
    if (cells.length) {
      const c = (s: string) => {
        const r = by(s)!;
        return cellNum(r.values[stat], meta, result.query_id, s);
      };
      const has = (s: string) => cells.some((x) => x.s === s);
      parts.push(
        has("approaching_target")
          ? say`${has("within_target") ? c("within_target") : L("none")} ${L(ctx.unitPlural)} are within the ${L(ctx.targetName)}, ${c("approaching_target")} approaching it and ${has("outside_target") ? c("outside_target") : L("none")} outside it.`
          : say`${has("within_target") ? c("within_target") : L("none")} ${L(ctx.unitPlural)} are within the ${L(ctx.targetName)} and ${has("outside_target") ? c("outside_target") : L("none")} outside it.`,
      );
    }
  }
  if (!parts.length) return null;
  const outsideShare = within ? derived("complement", [within.cell.value!], "share") : null;
  return {
    finding: join(...parts),
    operational_meaning: outsideShare ? say`${outsideShare} of eligible ${L(ctx.unitPlural)} exceeded the ${L(ctx.targetName)}.` : null,
    decision_consideration:
      within && within.cell.value! >= 1
        ? say`Monitor: every eligible record is within the target.`
        : gdim
          ? say`Review the workflow of the ${L(ctx.unitPlural)} outside the target, starting with the group that has the most of them.`
          : say`Review the workflow of the ${L(ctx.unitPlural)} outside the target.`,
    decision_category: within && within.cell.value! >= 1 ? "monitor" : "review_workflow",
    limitation_category: "target_provenance",
    facts,
    limitations: [...baseLimitations(ctx, 0), targetProvenance(ctx)],
    evidence_query_ids: ctx.totals ? [result.query_id, ctx.totals.queryId] : [result.query_id],
  };
}

function bottleneckRule({ result, ctx }: RuleInput): Partial<Interpretation> | null {
  const dim = result.dimensions[0]?.key;
  const share = "stage_share_of_path_time";
  if (!dim || !result.request.metrics.includes(share)) return null;
  const sm = metaOf(result, share) ?? { key: share, unit: "share" } as MetricMeta;
  const rows = result.rows.filter((r) => displayable(r.values[share]));
  const key = (r: Row) => String(r.dimensions[dim].value);
  const pathsRow = result.rows.find((r) => r.values.complete_path_volume?.value != null);
  const paths = pathsRow ? pathsRow.values.complete_path_volume.value! : (rows[0]?.values[share]?.n ?? 0);
  const pathsNum = pathsRow ? countNum(paths, result.query_id, "complete_path_volume", key(pathsRow)) : countNum(paths, result.query_id, `${share}.n`, rows[0] ? key(rows[0]) : null);
  const lims = [...baseLimitations(ctx, 0), "Only complete paths (every stage measurable and in order) are included.", "Shares are time-weighted: stage means and totals add up, medians do not. They show where time is spent, not why."];
  if (rows.length < 2 || paths < MIN_COMPLETE_PATHS) {
    return {
      finding: say`Stage shares are shown for ${pathsNum} complete paths; that is too few to name one stage as the largest (minimum ${countNum(MIN_COMPLETE_PATHS, "contract", "min_complete_paths", null)}).`,
      decision_consideration: say`Validate stage timestamps so more workflows have a complete path before comparing stages.`,
      decision_category: "validate",
      limitation_category: "complete_paths_only",
      facts: { top_stage: null, paths },
      limitations: lims,
      sample_size: paths,
    };
  }
  const sorted = [...rows].sort((a, b) => b.values[share].value! - a.values[share].value!);
  const top = sorted[0];
  const next = sorted[1];
  const pts = derived("share_points", [top.values[share].value!, next.values[share].value!], "points");
  const mean = top.values.stage_mean_minutes;
  return {
    finding: say`${L(top.dimensions[dim].label)} accounts for the largest share of measured workflow time: ${cellNum(top.values[share], sm, result.query_id, key(top))} across ${pathsNum} complete paths, ${pts} more than ${L(next.dimensions[dim].label)} (${cellNum(next.values[share], sm, result.query_id, key(next))}).`,
    operational_meaning: displayable(mean) ? say`On average, ${L(top.dimensions[dim].label)} takes ${cellNum(mean, metaOf(result, "stage_mean_minutes"), result.query_id, key(top))} of each complete path.` : null,
    decision_consideration: say`Review resource, staffing and process data for ${L(top.dimensions[dim].label)} before changing the workflow; this chart shows where time is spent, not why.`,
    decision_category: "review_resource_process_data",
    limitation_category: "time_weighted",
    facts: { top_stage: key(top), top_share: top.values[share].value!, next_stage: key(next), paths },
    limitations: lims,
    sample_size: paths,
  };
}

function twoWayRule({ result, ctx }: RuleInput): Partial<Interpretation> | null {
  const [d0, d1] = result.dimensions.map((d) => d.key);
  const stat = result.request.metrics[0];
  if (!d0 || !d1 || !stat) return null;
  const meta = metaOf(result, stat);
  const minN = INTERPRETATION.heatmap_min_cell_n;
  const isCount = unitOf(meta) === "count";
  const cells = result.rows.filter((r) => displayable(r.values[stat]) && !isUnspecified(r.dimensions[d0].value) && !isUnspecified(r.dimensions[d0].label) && !isUnspecified(r.dimensions[d1].value) && !isUnspecified(r.dimensions[d1].label) && (isCount || nOf(r, stat) >= minN));
  const total = result.rows.length;
  if (!cells.length) {
    return {
      finding: say`No cell meets the minimum of ${countNum(minN, "contract", "heatmap_min_cell_n", null)} records, so no cell is described.`,
      decision_consideration: say`Monitor as more records become available.`,
      decision_category: "monitor",
      limitation_category: "small_groups",
      facts: { eligible_groups: 0 },
      limitations: baseLimitations(ctx, 0),
    };
  }
  const key = (r: Row) => `${r.dimensions[d0].value}|${r.dimensions[d1].value}`;
  const sorted = [...cells].sort((a, b) => b.values[stat].value! - a.values[stat].value! || (key(a) < key(b) ? -1 : 1));
  const hi = sorted[0];
  const lo = sorted[sorted.length - 1];
  const lab = (r: Row) => L(`${r.dimensions[d0].label} · ${r.dimensions[d1].label}`);
  const v = (r: Row) => cellNum(r.values[stat], meta, result.query_id, key(r));
  const n = (r: Row) => countNum(nOf(r, stat), result.query_id, `${stat}.n`, key(r));
  const parts = [
    isCount
      ? say`The largest cell is ${lab(hi)}: ${v(hi)}.`
      : say`The highest displayable cell is ${lab(hi)}: ${v(hi)} (n = ${n(hi)}); the lowest is ${lab(lo)}: ${v(lo)} (n = ${n(lo)}).`,
  ];
  if (!isCount) parts.push(say`${countNum(cells.length, result.query_id, "cells", null)} of ${countNum(total, result.query_id, "cells", null)} cells meet the minimum of ${countNum(minN, "contract", "heatmap_min_cell_n", null)} records.`);
  return {
    finding: join(...parts),
    operational_meaning: null,
    decision_consideration: isCount ? say`Investigate the largest cell first.` : say`Compare the ${lab(hi)} cell with similar periods or groups before drawing conclusions.`,
    decision_category: isCount ? "investigate" : "compare",
    limitation_category: "small_groups",
    facts: { high: key(hi), low: key(lo), high_value: hi.values[stat].value!, low_value: lo.values[stat].value!, eligible_groups: cells.length },
    limitations: [...baseLimitations(ctx, 0), `Cells with fewer than ${minN} records are not described.`, "Each cell is computed from its own records; differences are associations, not evidence of cause."],
  };
}

function scatterRule({ result, ctx }: RuleInput): Partial<Interpretation> | null {
  const dim = result.dimensions[0]?.key;
  const stat = primaryStat(result);
  const vol = result.request.metrics.find((k) => k !== stat && (metaOf(result, k)?.type === "count" || k === "workflow_count"));
  if (!dim || !stat || !vol) return null;
  const meta = metaOf(result, stat);
  const { groups } = rankGroups(result.rows, dim, stat);
  if (!groups.length) return null;
  const busiest = [...groups].sort((a, b) => (b.row.values[vol].value ?? 0) - (a.row.values[vol].value ?? 0) || (a.key < b.key ? -1 : 1))[0];
  const longest = groups[0];
  const sw = statWord(stat, meta);
  const vb = cellNum(busiest.row.values[vol], metaOf(result, vol), result.query_id, busiest.key);
  return {
    finding:
      busiest === longest
        ? say`${L(busiest.label)} has both the most ${L(ctx.unitPlural)} (${vb}) and the longest ${sw} (${cellNum(busiest.row.values[stat], meta, result.query_id, busiest.key)}) among the displayable groups.`
        : say`The highest-volume group, ${L(busiest.label)} (${vb}), has a ${sw} of ${cellNum(busiest.row.values[stat], meta, result.query_id, busiest.key)}; the longest ${sw} is ${L(longest.label)} (${cellNum(longest.row.values[stat], meta, result.query_id, longest.key)}, n = ${countNum(longest.n, result.query_id, `${stat}.n`, longest.key)}).`,
    operational_meaning: null,
    decision_consideration: say`Compare the process steps of high-volume and long-turnaround groups; the chart shows an association, not a cause.`,
    decision_category: "compare",
    limitation_category: "association_not_cause",
    facts: { high: longest.key, second: busiest.key, eligible_groups: groups.length },
    limitations: [...baseLimitations(ctx, 0), "Each point is a group. No correlation statistic is calculated; the pattern is an association, not a cause."],
  };
}

function volumeRule({ result, ctx }: RuleInput): Partial<Interpretation> | null {
  const dim = result.dimensions[0]?.key;
  const stat = result.request.metrics[0];
  if (!dim || !stat) return null;
  const meta = metaOf(result, stat);
  const rows = result.rows.filter((r) => displayable(r.values[stat]));
  if (!rows.length) return null;
  const key = (r: Row) => String(r.dimensions[dim].value);
  if (dim === "funnel_step" && rows.length >= 2) {
    const first = rows[0];
    const last = rows[rows.length - 1];
    return {
      finding: say`Of ${cellNum(first.values[stat], meta, result.query_id, key(first))} rows at “${L(first.dimensions[dim].label)}”, ${cellNum(last.values[stat], meta, result.query_id, key(last))} remain at “${L(last.dimensions[dim].label)}”.`,
      decision_consideration: say`Review the largest drop between steps with the data owners.`,
      decision_category: "review_workflow",
      limitation_category: "none",
      facts: { high: key(first), low: key(last) },
      limitations: baseLimitations(ctx, 0),
    };
  }
  const top = [...rows].filter((r) => !isUnspecified(r.dimensions[dim].value) && !isUnspecified(r.dimensions[dim].label)).sort((a, b) => b.values[stat].value! - a.values[stat].value! || (key(a) < key(b) ? -1 : 1))[0] ?? rows[0];
  const isHour = dim === "hour_of_day";
  const isReason = dim.includes("reason");
  const top_v = cellNum(top.values[stat], meta, result.query_id, key(top));
  const name = L(top.dimensions[dim].label);
  return {
    finding: isHour
      ? say`The busiest hour is ${name} (${top_v}).`
      : isReason
        ? say`The most common exclusion reason is “${name}” (${top_v}).`
        : say`${name} is the largest ${L(result.dimensions[0].label.toLowerCase())} group: ${top_v}.`,
    operational_meaning: null,
    decision_consideration: isHour
      ? say`Compare resource and staffing data with the peak at ${name}.`
      : isReason
        ? say`Validate the “${name}” records with the data owners; they are the largest source of exclusions.`
        : say`Review the ${name} group first; it is the largest.`,
    decision_category: isHour ? "review_resource_process_data" : isReason ? "validate" : "review_workflow",
    limitation_category: "none",
    facts: { high: key(top), high_value: top.values[stat].value! },
    limitations: baseLimitations(ctx, 0),
  };
}

// ------------------------------------------------------------------------------- dispatch
/** The result a visual's interpretation reads (series without dimensions become groups). */
export function resultForInterpretation(visual: Visual): Result | null {
  if (visual.result) return visual.result;
  const series = visual.series ?? [];
  if (!series.length) return null;
  const first = series[0].result;
  if ((first.request.dimensions ?? []).length) return first;
  // One row per series (a measure each): compare the measures descriptively.
  const rows = series
    .map((s) => {
      const row = s.result.totals ?? s.result.rows[0];
      return row ? ({ ...row, dimensions: { measure: { value: s.value, label: s.label } } } as Row) : null;
    })
    .filter((r): r is Row => r !== null);
  return { ...first, query_id: series.map((s) => s.result.query_id).join("+"), dimensions: [{ key: "measure", label: "Measure" }], rows, definition: { kind: "series", code: visual.key, display_name: "" } };
}

export function interpretationKind(visual: Visual, result: Result): Kind | null {
  const dims = result.dimensions.map((d) => d.key);
  const metrics = result.request.metrics;
  if (visual.visual === "kpi" || visual.visual === "table" || !dims.length) return null;
  if (metrics.every((k) => k.startsWith("pipeline_"))) return null;
  if (metrics.includes("stage_share_of_path_time") && dims.length === 1) return "bottleneck";
  if (dims.includes("target_status")) return "target";
  if (dims.length === 2) return "two_way";
  if (visual.visual === "histogram" || ["duration_band", "duration_bin", "tat_band"].includes(dims[0])) return "distribution";
  if (visual.visual === "box_plot") return "variation";
  if (visual.visual === "scatter") return "scatter";
  const stat = primaryStat(result);
  const unit = unitOf(stat ? metaOf(result, stat) : undefined);
  if (unit === "count") return "volume";
  if (visual.key.startsWith("rank_") || /^(slowest|longest)/i.test(visual.title) || visual.key.includes("ranked")) return "ranking";
  return "comparison";
}

export function interpretVisual(visual: Visual, ctx: InterpretContext): Interpretation | null {
  const result = resultForInterpretation(visual);
  if (!result) return null;
  const kind = interpretationKind(visual, result);
  if (!kind) return null;
  const input = { visual, result, ctx };
  const rule =
    kind === "comparison" || kind === "ranking"
      ? comparisonRule(input, kind === "ranking")
      : kind === "distribution"
        ? distributionRule(input)
        : kind === "variation"
          ? variationRule(input)
          : kind === "target"
            ? targetRule(input)
            : kind === "bottleneck"
              ? bottleneckRule(input)
              : kind === "two_way"
                ? twoWayRule(input)
                : kind === "scatter"
                  ? scatterRule(input)
                  : volumeRule(input);
  if (!rule || !rule.finding) return null;
  const reliabilityNote = reliabilityConsideration(ctx);
  const filters = (result.filters_applied ?? []).map((f) => ({ dimension: f.dimension, label: f.label, value: f.values.map((v) => v.label).join(", ") }));
  return {
    chart_id: visual.key,
    kind,
    metric: rule.metric ?? result.request.metrics[0],
    measure: measureName(result),
    filters,
    comparison: rule.comparison ?? (result.dimensions.length ? `by ${result.dimensions.map((d) => d.label.toLowerCase()).join(" and ")}` : null),
    finding: rule.finding,
    operational_meaning: rule.operational_meaning ?? null,
    decision_consideration: reliabilityNote ?? rule.decision_consideration ?? null,
    sample_size: rule.sample_size ?? null,
    data_reliability: ctx.reliability,
    limitations: [...new Set(rule.limitations ?? [])],
    evidence_query_ids: rule.evidence_query_ids ?? [result.query_id],
    facts: rule.facts ?? {},
    decision_category: reliabilityNote ? "validate" : (rule.decision_category ?? "monitor"),
    limitation_category: rule.limitation_category ?? "none",
  };
}

/** Every statement of an interpretation (finding, meaning, consideration). */
export function statements(i: Interpretation): Statement[] {
  return [i.finding, i.operational_meaning, i.decision_consideration].filter((s): s is Statement => !!s);
}
