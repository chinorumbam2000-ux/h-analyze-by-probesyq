// Presentation helpers. They choose WHICH governed value to show and how to label it; they
// never derive a statistic. Every displayed number is a snapshot `display` string or a
// snapshot `value` handed to the chart as-is.
import type { Cell, DesignTokens, MetricMeta, Registry, Result, Row, Visual } from "../data/types";

/** Official PhysioNet titles of the source datasets recorded in manifest.generated_from. */
export const DATASET_TITLES: Record<string, string> = {
  mimic_iv_demo: "MIMIC-IV Clinical Database Demo",
  mimic_iv_ed_demo: "MIMIC-IV-ED Demo",
};

export function datasetList(datasets: { dataset: string; version: string }[]): string {
  return datasets.map((d) => `${DATASET_TITLES[d.dataset] ?? d.dataset.replaceAll("_", " ")} v${d.version}`).join(", ");
}

export const WITHHELD = "suppressed";

/** Name of a target by its type: the public application's illustrative targets, or a target the user entered in the workspace. */
export function targetName(t: { target_type?: string | null } | null | undefined, capital = false): string {
  const name = t?.target_type === "user_target" ? "user-provided target" : "illustrative target";
  return capital ? name[0].toUpperCase() + name.slice(1) : name;
}

/** Groups named in a status note: the “Not recorded” lab priority group / the “A” and “B” … groups. */
export function groupPhrase(labels: string[], dimension?: string | null): string {
  const quoted = labels.map((l) => `“${l}”`);
  const list = quoted.length > 1 ? `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}` : quoted[0];
  const d = dimension && dimension.length > 1 && dimension[1] === dimension[1].toLowerCase() ? dimension[0].toLowerCase() + dimension.slice(1) : dimension;
  return `the ${list} ${d ? `${d} group` : "group"}${labels.length > 1 ? "s" : ""}`;
}

/** Chart footnote for categories with no eligible records (status no_data), which are not drawn. */
export function noDataNote(labels: string[], dimension?: string | null): string | null {
  return labels.length ? `Not drawn: no eligible records were available for ${groupPhrase(labels, dimension)}.` : null;
}

export function isWithheld(cell: Cell | undefined): boolean {
  return !!cell && cell.status === WITHHELD;
}

export function hasValue(cell: Cell | undefined): cell is Cell & { value: number } {
  return !!cell && typeof cell.value === "number";
}

/** Text for a cell, exactly as governed (status-aware). */
export function cellText(cell: Cell | undefined, suppressedDisplay = "Suppressed"): string {
  if (!cell) return "–";
  if (cell.status === WITHHELD) return suppressedDisplay;
  if (cell.status === "withheld_below_display_min_n") return "n too small";
  if (cell.status === "no_data") return "–";
  return cell.display || "–";
}

export function nText(cell: Cell | undefined): string {
  if (!cell || cell.status === WITHHELD) return "Suppressed";
  return typeof cell.n === "number" ? cell.n.toLocaleString("en-US") : "–";
}

export function metricMeta(result: Result, key: string): MetricMeta | undefined {
  return result.metrics.find((m) => m.key === key);
}

export function dimLabel(row: Row, dim: string): string {
  return row.dimensions[dim]?.label ?? "–";
}

export function dimValue(row: Row, dim: string): string {
  const v = row.dimensions[dim]?.value;
  return v === null || v === undefined ? "" : String(v);
}

/** Results of a visual: one, or one per `vary` series. */
export function resultsOf(visual: Pick<Visual, "result" | "series">): Result[] {
  if (visual.series) return visual.series.map((s) => s.result);
  return visual.result ? [visual.result] : [];
}

/** The metrics plotted on the value axis: those sharing the first metric's unit. Counts that
 *  only support another metric's n stay in labels and tooltips (never a second axis). */
export function plottedMetrics(result: Result): MetricMeta[] {
  const ms = result.metrics;
  if (!ms.length) return [];
  const first = ms[0];
  return ms.filter((m) => m.unit === first.unit && m.type === first.type);
}

/** The count metric giving each row's n (eligible volume and the like), if requested. */
export function supportMetric(result: Result): MetricMeta | undefined {
  const plotted = new Set(plottedMetrics(result).map((m) => m.key));
  return result.metrics.find((m) => !plotted.has(m.key));
}

/**
 * Chart subtitle: statistics and unit, eligible population and target, all read from the
 * result ("Median and P90, minutes · 9,202 eligible tests · illustrative target 60 min").
 */
export function subtitleFor(visual: Pick<Visual, "result" | "series">, unitPlural: string, targetName: string): string | null {
  const r = resultsOf(visual)[0];
  if (!r) return null;
  const plotted = plottedMetrics(r);
  if (!plotted.length) return null;
  const names = plotted.map((m) => m.display_name.replace(/ TAT$/, "").replace(/^Share of path time$/, "share of path time"));
  const stats = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  const unit = plotted[0].unit === "minutes" ? ", minutes" : plotted[0].unit === "share" ? ", %" : "";
  const parts = [`${stats}${unit}`];
  const el = r.quality_context?.eligible;
  if (el && el.value !== null && el.status === "ok") parts.push(`${el.display} eligible ${unitPlural}`);
  const rows = [...r.rows, ...(r.totals ? [r.totals] : [])];
  const t = rows.map((row) => Object.values(row.target ?? {}).find((x) => x?.threshold !== null && x?.threshold !== undefined)).find((x) => x);
  if (t) parts.push(`${targetName} ${t.threshold} min`);
  return parts.join(" · ");
}

export function unitLabel(unit: string): string {
  switch (unit) {
    case "minutes":
      return "minutes";
    case "share":
      return "share";
    default:
      return unit;
  }
}

/** Axis tick text for a value of a given unit. Shares are stored as 0-1 in the snapshot. */
export function axisTick(unit: string, value: number): string {
  if (unit === "share") return `${Math.round(value * 100)}%`;
  if (Math.abs(value) >= 1000) return `${(value / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}k`;
  return value.toLocaleString("en-US");
}

/** Short reading note for a metric type, taken from the registry's interpretation rules. */
export function typeNote(registry: Registry, type: string): string {
  return registry.interpretation.metric_types[type] ?? "";
}

export function categorical(tokens: DesignTokens, i: number): string {
  return tokens.categorical[i % tokens.categorical.length].light;
}

export function statusColor(tokens: DesignTokens, status: string | null | undefined): string {
  if (!status) return tokens.status.no_target.light;
  if (status === "excluded_from_tat" || status === "excluded") return tokens.status.excluded.light;
  return (tokens.status[status] ?? tokens.status.no_target).light;
}

export const STATUS_ICON: Record<string, string> = {
  within_target: "✓",
  approaching_target: "▲",
  outside_target: "✕",
};

export function neutral(tokens: DesignTokens, key: string): string {
  return tokens.neutral[key]?.light ?? "#666666";
}
