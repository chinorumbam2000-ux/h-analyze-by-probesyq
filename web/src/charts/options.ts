// Visual -> ECharts option. Values are plotted exactly as exported; labels are the snapshot's
// display strings; target status, thresholds and shares come from the snapshot. Nothing here
// computes a statistic (no medians, sums, shares or threshold logic).
import type { Cell, DesignTokens, Registry, Result, Row, Visual } from "../data/types";
import {
  STATUS_ICON,
  axisTick,
  targetName,
  cellText,
  categorical,
  dimLabel,
  dimValue,
  groupPhrase,
  hasValue,
  isWithheld,
  metricMeta,
  neutral,
  noDataNote,
  nText,
  plottedMetrics,
  resultsOf,
  statusColor,
  supportMetric,
  typeNote,
} from "../lib/present";

// The option object is passed straight to echarts.setOption.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Option = Record<string, any>;

export interface ChartContext {
  tokens: DesignTokens;
  registry: Registry;
  /** Active page filter when this visual highlights instead of re-slicing. */
  highlight?: { dimension: string; value: string } | null;
  /** Local selection: which metric of a multi-metric chart to plot. */
  metricKey?: string | null;
}

export interface BuiltChart {
  option: Option;
  height: number;
  /** Category dimension and values in plotted order (for cross-filter clicks). */
  categories: { dimension: string; values: string[] } | null;
  footnotes: string[];
  summary: string;
}

const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function targetLine(row: Row, metric: string): string | null {
  const t = row.target?.[metric];
  if (!t || !t.status || t.threshold === null) return null;
  const icon = STATUS_ICON[t.status] ?? "";
  return `${icon} ${t.status_label} · ${targetName(t, true)} ${t.threshold} min`;
}

/** Tooltip HTML: category, metric, value, n, target status, limitation note. */
export function tip(
  ctx: ChartContext,
  result: Result,
  row: Row,
  metric: string,
  category: string,
  nCell?: Cell,
): string {
  const meta = metricMeta(result, metric);
  const cell = row.values[metric];
  const lines = [`<strong>${esc(category)}</strong>`];
  lines.push(`${esc(meta?.display_name ?? metric)}: <strong>${esc(cellText(cell))}</strong>`);
  const n = nCell ?? cell;
  lines.push(`n = ${esc(nText(n))}`);
  const t = targetLine(row, metric);
  if (t) lines.push(esc(t));
  if (isWithheld(cell)) {
    lines.push(`<span class="tt-note">Withheld under the small-cell policy.</span>`);
  } else if (meta) {
    const note = typeNote(ctx.registry, meta.type);
    if (note) lines.push(`<span class="tt-note">${esc(note)}</span>`);
  }
  return lines.join("<br/>");
}

function baseOption(ctx: ChartContext): Option {
  return {
    animation: false,
    aria: { enabled: true, decal: { show: false } },
    textStyle: { fontFamily: FONT, color: neutral(ctx.tokens, "text") },
    tooltip: {
      trigger: "item",
      confine: true,
      borderWidth: 1,
      borderColor: neutral(ctx.tokens, "gridline"),
      backgroundColor: "#ffffff",
      extraCssText: "box-shadow:none;border-radius:6px;max-width:300px;white-space:normal;",
      textStyle: { color: neutral(ctx.tokens, "text"), fontSize: 12, fontFamily: FONT },
      formatter: (p: { data?: { tip?: string } }) => p.data?.tip ?? "",
    },
  };
}

function valueAxis(ctx: ChartContext, unit: string, name?: string): Option {
  return {
    type: "value",
    name,
    nameTextStyle: { color: neutral(ctx.tokens, "secondary"), fontSize: 11, align: "left" },
    axisLabel: { color: neutral(ctx.tokens, "secondary"), fontSize: 11, formatter: (v: number) => axisTick(unit, v) },
    splitLine: { lineStyle: { color: neutral(ctx.tokens, "gridline") } },
    axisLine: { show: false },
    axisTick: { show: false },
  };
}

function categoryAxis(ctx: ChartContext, labels: string[], extra: Option = {}): Option {
  const { axisLabel, ...rest } = extra;
  return {
    type: "category",
    data: labels,
    axisLine: { lineStyle: { color: neutral(ctx.tokens, "axis") } },
    axisTick: { show: false },
    ...rest,
    axisLabel: { color: neutral(ctx.tokens, "text"), fontSize: 11, interval: 0, hideOverlap: false, ...(axisLabel ?? {}) },
  };
}

function dim(ctx: ChartContext, dimension: string, value: string): number {
  const h = ctx.highlight;
  return h && h.dimension === dimension && h.value !== value ? 0.3 : 1;
}

const WITHHELD_LABEL = (ctx: ChartContext, position: string) => ({
  show: true,
  position,
  formatter: "Suppressed",
  color: neutral(ctx.tokens, "secondary"),
  fontSize: 10,
});

/** A row whose every cell is no_data (no eligible records in the group). */
function empty(row: Row): boolean {
  const cells = Object.values(row.values);
  return (
    cells.some((c) => c.status === "no_data") &&
    cells.every((c) => c.status === "no_data" || (c.status === "ok" && c.value === 0))
  );
}

/** The "no category" row (e.g. Eligible (no exclusion)) when it counts nothing. */
function nullZero(row: Row, d: string): boolean {
  return dimValue(row, d) === "" && Object.values(row.values).every((c) => c.status === "ok" && c.value === 0);
}

function emptyNote(result: Result, registry: Registry): string | null {
  const d = result.request.dimensions?.[0];
  if (!d) return null;
  return noDataNote(result.rows.filter(empty).map((r) => dimLabel(r, d)), registry.dimensions[d]?.label);
}

function rowsWithCategory(result: Result): { row: Row; label: string; value: string }[] {
  const d = result.request.dimensions?.[0];
  return result.rows.filter((row) => !d || !(empty(row) || nullZero(row, d))).map((row) => ({
    row,
    label: d ? dimLabel(row, d) : "All",
    value: d ? dimValue(row, d) : "",
  }));
}

function countWithheld(results: Result[], metrics: string[]): number {
  let k = 0;
  for (const r of results) for (const row of r.rows) if (metrics.some((m) => isWithheld(row.values[m]))) k += 1;
  return k;
}

function withheldNote(k: number, what = "group"): string | null {
  if (!k) return null;
  return `${k} ${what}${k === 1 ? "" : "s"} withheld under the small-cell policy (shown as "Suppressed").`;
}

// ------------------------------------------------------------------------- bars and columns
function barChart(visual: Visual, ctx: ChartContext, horizontal: boolean): BuiltChart {
  const results = resultsOf(visual);
  const first = results[0];
  const dims = first.request.dimensions ?? [];
  const catDim = dims[0] ?? null;
  let plotted = plottedMetrics(first);
  if (ctx.metricKey) {
    const chosen = plotted.filter((m) => m.key === ctx.metricKey);
    if (chosen.length) plotted = chosen;
  }
  // Several definitions per category: one measure at a time (the local toggle picks which).
  if (visual.series && dims.length === 1) plotted = plotted.slice(0, 1);
  const support = supportMetric(first);
  const unit = plotted[0]?.unit ?? "";

  // Categories and the rows behind each (one result, or one row per vary series).
  type Item = { label: string; value: string; row: Row; result: Result };
  let cats: Item[];
  let groups: { name: string; items: Item[] }[];
  if (visual.series && !catDim) {
    cats = visual.series.map((s) => ({ label: s.label, value: s.value, row: s.result.rows[0], result: s.result }));
    groups = plotted.map((m) => ({ name: m.display_name, items: cats }));
  } else if (visual.series && catDim) {
    cats = rowsWithCategory(first).map((c) => ({ ...c, result: first }));
    groups = visual.series.map((s) => ({
      name: s.label,
      items: cats.map((c) => {
        const row = s.result.rows.find((r) => dimValue(r, catDim) === c.value) ?? c.row;
        return { ...c, row, result: s.result };
      }),
    }));
  } else {
    cats = rowsWithCategory(first).map((c) => ({ ...c, result: first }));
    groups = plotted.map((m) => ({ name: m.display_name, items: cats }));
  }
  const metricOfGroup = (gi: number) => (visual.series && catDim ? plotted[0].key : plotted[gi]?.key ?? plotted[0].key);

  const series: Option[] = groups.map((g, gi) => {
    const m = metricOfGroup(gi);
    return {
      type: "bar",
      name: g.name,
      barMaxWidth: horizontal ? 18 : 34,
      barGap: "12%",
      itemStyle: { color: categorical(ctx.tokens, gi), borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] },
      emphasis: { focus: "none" },
      data: g.items.map((it) => {
        const cell = it.row.values[m];
        const nCell = support ? it.row.values[support.key] : undefined;
        const t = tip(ctx, it.result, it.row, m, visual.series && catDim ? `${it.label} · ${g.name}` : it.label, nCell);
        if (isWithheld(cell)) {
          return { value: 0, tip: t, itemStyle: { color: "transparent" }, label: gi === 0 ? WITHHELD_LABEL(ctx, horizontal ? "insideLeft" : "insideBottom") : { show: false } };
        }
        return {
          value: hasValue(cell) ? cell.value : null,
          tip: t,
          itemStyle: { opacity: catDim ? dim(ctx, catDim, it.value) : 1 },
        };
      }),
      label: {
        show: horizontal || cats.length <= 4,
        position: horizontal ? "right" : "top",
        fontSize: 10,
        color: neutral(ctx.tokens, "secondary"),
        formatter: (p: { dataIndex: number }) => {
          const it = g.items[p.dataIndex];
          const cell = it.row.values[m];
          if (isWithheld(cell)) return "";
          // A count plotted with a supporting rate (e.g. visits and admitted share): show both.
          if (support?.type === "rate" && !horizontal) return `${cellText(cell)}\n${cellText(it.row.values[support.key])} ${support.display_name.toLowerCase()}`;
          return cellText(cell);
        },
      },
    };
  });

  // Illustrative-target reference: one line when every row shares a threshold, else a marker per category.
  const tm = plotted[0];
  const marks: { value: string; threshold: number; label: string; name: string }[] = [];
  if (tm?.target_comparable && !(visual.series && catDim)) {
    for (const it of cats) {
      const t = it.row.target?.[tm.key];
      if (t && t.threshold !== null && t.threshold !== undefined) marks.push({ value: it.label, threshold: t.threshold, label: t.target_code ?? "", name: targetName(t, true) });
    }
  }
  const thresholds = new Set(marks.map((x) => x.threshold));
  if (marks.length && thresholds.size === 1 && series[0]) {
    const th = marks[0].threshold;
    series[0].markLine = {
      symbol: "none",
      silent: true,
      lineStyle: { type: "dashed", color: neutral(ctx.tokens, "text"), width: 1 },
      label: { formatter: `${marks[0].name} ${th} min`, color: neutral(ctx.tokens, "text"), fontSize: 10, position: horizontal ? "end" : "insideEndTop" },
      data: [horizontal ? { xAxis: th } : { yAxis: th }],
    };
  } else if (marks.length) {
    series.push({
      type: "scatter",
      name: marks[0].name,
      symbol: "rect",
      symbolSize: horizontal ? [3, 22] : [30, 3],
      itemStyle: { color: neutral(ctx.tokens, "text") },
      z: 5,
      data: marks.map((mk) => {
        const point = horizontal ? [mk.threshold, mk.value] : [mk.value, mk.threshold];
        return { value: point, tip: `<strong>${esc(mk.value)}</strong><br/>${mk.name}: ${mk.threshold} min<br/><span class="tt-note">${mk.name.startsWith("User") ? "Entered by you; not a benchmark." : "Not a clinical standard."}</span>` };
      }),
    });
  }

  const labels = cats.map((c) => c.label);
  const vAxis = valueAxis(ctx, unit, plotted.length === 1 ? undefined : undefined);
  // Many vertical categories (e.g. 24 hours): let the axis skip labels rather than overlap them.
  const crowded = !horizontal && labels.length > 12;
  const cAxis = categoryAxis(
    ctx,
    labels,
    horizontal
      ? { inverse: true, axisLabel: { width: 150, overflow: "truncate" } }
      : { axisLabel: crowded ? { interval: "auto", hideOverlap: true, fontSize: 10 } : { width: 90, overflow: "break" } },
  );
  const legend = groups.length > 1 || marks.length > 0;
  const option: Option = {
    ...baseOption(ctx),
    legend: legend
      ? { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11, color: neutral(ctx.tokens, "secondary") } }
      : undefined,
    grid: { left: horizontal ? 8 : 8, right: horizontal ? 64 : 12, top: legend ? 34 : 14, bottom: 8, containLabel: true },
    xAxis: horizontal ? vAxis : cAxis,
    yAxis: horizontal ? cAxis : vAxis,
    series,
  };
  const withheld = countWithheld(results, plotted.map((m) => m.key));
  const notes = [withheldNote(withheld), emptyNote(first, ctx.registry)].filter(Boolean) as string[];
  if (first.truncated) notes.push(`Top ${cats.length} shown, in the governed order.`);
  return {
    option,
    height: horizontal ? Math.max(180, 36 + cats.length * (groups.length > 1 ? 34 : 26)) : 280,
    categories: catDim ? { dimension: catDim, values: cats.map((c) => c.value) } : null,
    footnotes: notes,
    summary: `${visual.title}: ${cats.map((c) => `${c.label} ${cellText(c.row.values[plotted[0]?.key])}`).join("; ")}.`,
  };
}

// ------------------------------------------------------------------------- donut
function donut(visual: Visual, ctx: ChartContext): BuiltChart {
  const r = resultsOf(visual)[0];
  const d = r.request.dimensions![0];
  const m = r.request.metrics[0];
  const rows = rowsWithCategory(r);
  const shown = rows.filter((x) => hasValue(x.row.values[m]) && (x.row.values[m].value as number) > 0);
  const option: Option = {
    ...baseOption(ctx),
    legend: { bottom: 0, left: "center", itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11 } },
    series: [
      {
        type: "pie",
        radius: ["52%", "76%"],
        center: ["50%", "45%"],
        avoidLabelOverlap: true,
        padAngle: 1,
        itemStyle: { borderColor: "#ffffff", borderWidth: 2, borderRadius: 3 },
        label: { formatter: (p: { data: { display: string } }) => p.data.display, fontSize: 11, color: neutral(ctx.tokens, "text") },
        data: shown.map((x) => ({
          name: d === "target_status" ? `${STATUS_ICON[x.value] ?? ""} ${x.label}`.trim() : x.label,
          value: x.row.values[m].value,
          display: x.row.values[m].display,
          tip: tip(ctx, r, x.row, m, x.label),
          itemStyle: {
            color: d === "target_status" ? statusColor(ctx.tokens, x.value) : categorical(ctx.tokens, rows.indexOf(x)),
            opacity: dim(ctx, d, x.value),
          },
        })),
      },
    ],
  };
  const withheld = rows.filter((x) => isWithheld(x.row.values[m])).length;
  return {
    option,
    height: 260,
    categories: { dimension: d, values: shown.map((x) => x.value) },
    footnotes: [withheldNote(withheld, "slice")].filter(Boolean) as string[],
    summary: `${visual.title}: ${rows.map((x) => `${x.label} ${cellText(x.row.values[m])}`).join("; ")}.`,
  };
}

// ------------------------------------------------------------------------- stacked bars (2-D)
function stacked(visual: Visual, ctx: ChartContext): BuiltChart {
  const r = resultsOf(visual)[0];
  const [d0, d1] = r.request.dimensions!;
  const m = r.request.metrics[0];
  const cats: { value: string; label: string }[] = [];
  const stacks: { value: string; label: string }[] = [];
  const counts = (pred: (row: Row) => boolean) =>
    r.rows.some((row) => pred(row) && (isWithheld(row.values[m]) || (hasValue(row.values[m]) && row.values[m].value !== 0)));
  for (const row of r.rows) {
    if (!counts((x) => dimValue(x, d0) === dimValue(row, d0)) || !counts((x) => dimValue(x, d1) === dimValue(row, d1))) continue;
    if (!cats.some((c) => c.value === dimValue(row, d0))) cats.push({ value: dimValue(row, d0), label: dimLabel(row, d0) });
    if (!stacks.some((c) => c.value === dimValue(row, d1))) stacks.push({ value: dimValue(row, d1), label: dimLabel(row, d1) });
  }
  const meta = metricMeta(r, m);
  const series = stacks.map((s, si) => ({
    type: "bar",
    name: d1 === "target_status" ? `${STATUS_ICON[s.value] ?? ""} ${s.label}`.trim() : s.label,
    stack: "total",
    barMaxWidth: 26,
    itemStyle: {
      color: d1 === "target_status" ? statusColor(ctx.tokens, s.value) : categorical(ctx.tokens, si),
      borderColor: "#ffffff",
      borderWidth: 1,
    },
    data: cats.map((c) => {
      const row = r.rows.find((x) => dimValue(x, d0) === c.value && dimValue(x, d1) === s.value);
      const cell = row?.values[m];
      if (!row || !hasValue(cell)) return { value: null, tip: row ? tip(ctx, r, row, m, `${c.label} · ${s.label}`) : "" };
      return { value: cell.value, tip: tip(ctx, r, row, m, `${c.label} · ${s.label}`), itemStyle: { opacity: dim(ctx, d0, c.value) } };
    }),
  }));
  const option: Option = {
    ...baseOption(ctx),
    legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 } },
    grid: { left: 8, right: 24, top: 40, bottom: 8, containLabel: true },
    xAxis: valueAxis(ctx, meta?.unit ?? ""),
    yAxis: categoryAxis(ctx, cats.map((c) => c.label), { inverse: true }),
    series,
  };
  const withheld = r.rows.filter((row) => isWithheld(row.values[m])).length;
  return {
    option,
    height: Math.max(200, 70 + cats.length * 40),
    categories: { dimension: d0, values: cats.map((c) => c.value) },
    footnotes: [withheldNote(withheld, "segment")].filter(Boolean) as string[],
    summary: `${visual.title}, ${meta?.display_name ?? m} by ${cats.map((c) => c.label).join(", ")} and ${stacks.map((s) => s.label).join(", ")}.`,
  };
}

// ------------------------------------------------------------------------- heatmap
function heatmap(visual: Visual, ctx: ChartContext): BuiltChart {
  const r = resultsOf(visual)[0];
  const [d0, d1] = r.request.dimensions!;
  const m = r.request.metrics[0];
  const ys: { value: string; label: string }[] = [];
  const xs: { value: string; label: string }[] = [];
  const emptyY = new Set<string>();
  for (const row of r.rows) {
    if (!ys.some((c) => c.value === dimValue(row, d0))) ys.push({ value: dimValue(row, d0), label: dimLabel(row, d0) });
    if (!xs.some((c) => c.value === dimValue(row, d1))) xs.push({ value: dimValue(row, d1), label: dimLabel(row, d1) });
  }
  for (const y of ys) {
    const rowsY = r.rows.filter((row) => dimValue(row, d0) === y.value);
    if (rowsY.every((row) => row.values[m].status === "no_data")) emptyY.add(y.value);
  }
  const emptyLabels = ys.filter((y) => emptyY.has(y.value)).map((y) => y.label);
  ys.splice(0, ys.length, ...ys.filter((y) => !emptyY.has(y.value)));
  const values = r.rows.map((row) => row.values[m]).filter(hasValue).map((c) => c.value);
  const data = r.rows.filter((row) => !emptyY.has(dimValue(row, d0))).map((row) => {
    const cell = row.values[m];
    const x = xs.findIndex((c) => c.value === dimValue(row, d1));
    const y = ys.findIndex((c) => c.value === dimValue(row, d0));
    const t = tip(ctx, r, row, m, `${dimLabel(row, d0)} · ${dimLabel(row, d1)}`);
    if (!hasValue(cell)) {
      return { value: [x, y, "-"], tip: t, itemStyle: { color: neutral(ctx.tokens, "suppressed_cell"), decal: { symbol: "rect", dashArrayX: [1, 0], dashArrayY: [2, 4], rotation: Math.PI / 4, color: neutral(ctx.tokens, "axis") } } };
    }
    return { value: [x, y, cell.value], tip: t };
  });
  const hourLabels = d1 === "hour_of_day";
  const option: Option = {
    ...baseOption(ctx),
    grid: { left: 8, right: 8, top: 8, bottom: 56, containLabel: true },
    xAxis: categoryAxis(ctx, xs.map((c) => (hourLabels ? c.label.slice(0, 2) : c.label)), { splitArea: { show: false }, axisLabel: { interval: hourLabels ? 1 : 0, fontSize: 10 } }),
    yAxis: categoryAxis(ctx, ys.map((c) => c.label), { inverse: true }),
    visualMap: {
      min: values.length ? Math.min(...values) : 0,
      max: values.length ? Math.max(...values) : 1,
      calculable: false,
      orient: "horizontal",
      left: "center",
      bottom: 0,
      itemHeight: 140,
      itemWidth: 10,
      text: ["longer", "shorter"],
      textStyle: { fontSize: 10, color: neutral(ctx.tokens, "secondary") },
      inRange: { color: ctx.tokens.sequential_blue },
      formatter: (v: number) => `${Math.round(v)} min`,
    },
    series: [
      {
        type: "heatmap",
        data,
        itemStyle: { borderColor: "#ffffff", borderWidth: 2, borderRadius: 2 },
        emphasis: { itemStyle: { borderColor: neutral(ctx.tokens, "text"), borderWidth: 1 } },
        label: { show: false },
      },
    ],
  };
  const withheld = r.rows.filter((row) => isWithheld(row.values[m])).length;
  return {
    option,
    height: Math.max(200, 90 + ys.length * 38),
    categories: { dimension: d0, values: ys.map((c) => c.value) },
    footnotes: [
      withheldNote(withheld, "cell"),
      noDataNote(emptyLabels, ctx.registry.dimensions[d0]?.label),
      "Colour scale: shortest to longest shown cell; hatched cells are withheld or have no data.",
    ].filter(Boolean) as string[],
    summary: `${visual.title}: ${metricMeta(r, m)?.display_name} by ${ys.map((c) => c.label).join(", ")} across ${xs.length} ${d1.replaceAll("_", " ")} groups.`,
  };
}

// ------------------------------------------------------------------------- scatter
function scatter(visual: Visual, ctx: ChartContext): BuiltChart {
  const r = resultsOf(visual)[0];
  const d = r.request.dimensions![0];
  const [mx, my] = r.request.metrics;
  const rows = rowsWithCategory(r);
  const shown = rows.filter((x) => hasValue(x.row.values[mx]) && hasValue(x.row.values[my]));
  const mxMeta = metricMeta(r, mx)!;
  const myMeta = metricMeta(r, my)!;
  const option: Option = {
    ...baseOption(ctx),
    grid: { left: 8, right: 20, top: 30, bottom: 28, containLabel: true },
    xAxis: { ...valueAxis(ctx, mxMeta.unit, `${mxMeta.display_name} (log scale)`), type: "log", nameLocation: "middle", nameGap: 26, splitLine: { show: false } },
    yAxis: { ...valueAxis(ctx, myMeta.unit, myMeta.display_name), nameLocation: "end" },
    series: [
      {
        type: "scatter",
        symbolSize: 10,
        itemStyle: { color: categorical(ctx.tokens, 0), borderColor: "#ffffff", borderWidth: 2, opacity: 0.9 },
        data: shown.map((x) => ({
          value: [x.row.values[mx].value, x.row.values[my].value],
          tip: `${tip(ctx, r, x.row, my, x.label, x.row.values[mx])}`,
        })),
      },
    ],
  };
  const withheld = rows.length - shown.length;
  return {
    option,
    height: 300,
    categories: null,
    footnotes: [withheld ? `${withheld} ${d.replaceAll("_", " ")} groups withheld or without data are not plotted.` : null].filter(Boolean) as string[],
    summary: `${visual.title}: ${shown.length} groups plotted, ${mxMeta.display_name} against ${myMeta.display_name}.`,
  };
}

// ------------------------------------------------------------------------- histogram
function histogram(visual: Visual, ctx: ChartContext): BuiltChart {
  const r = resultsOf(visual)[0];
  const d = r.request.dimensions![0];
  const m = r.request.metrics[0];
  const rows = rowsWithCategory(r);
  const option: Option = {
    ...baseOption(ctx),
    grid: { left: 8, right: 12, top: 14, bottom: 8, containLabel: true },
    xAxis: categoryAxis(ctx, rows.map((x) => x.label.replace(" min", "")), { name: "minutes", nameLocation: "end", nameTextStyle: { fontSize: 10, color: neutral(ctx.tokens, "secondary") }, axisLabel: { interval: 0, rotate: rows.length > 8 ? 40 : 0, fontSize: 10 } }),
    yAxis: valueAxis(ctx, "count"),
    series: [
      {
        type: "bar",
        barCategoryGap: "4%",
        itemStyle: { color: categorical(ctx.tokens, 0), borderRadius: [3, 3, 0, 0] },
        data: rows.map((x) => {
          const cell = x.row.values[m];
          const t = tip(ctx, r, x.row, m, x.label);
          if (isWithheld(cell)) return { value: 0, tip: t, label: WITHHELD_LABEL(ctx, "insideBottom") };
          return { value: hasValue(cell) ? cell.value : null, tip: t };
        }),
      },
    ],
  };
  const withheld = rows.filter((x) => isWithheld(x.row.values[m])).length;
  return {
    option,
    height: 260,
    categories: null,
    footnotes: [withheldNote(withheld, "band")].filter(Boolean) as string[],
    summary: `${visual.title}: ${rows.map((x) => `${x.label} ${cellText(x.row.values[m])}`).join("; ")}.`,
  };
  void d;
}

// ------------------------------------------------------------------------- box plot
const BOX = ["tat_p10_minutes", "tat_p25_minutes", "tat_median_minutes", "tat_p75_minutes", "tat_p90_minutes"];

function boxPlot(visual: Visual, ctx: ChartContext): BuiltChart {
  const r = resultsOf(visual)[0];
  const d = r.request.dimensions![0];
  const rows = rowsWithCategory(r);
  const complete = rows.filter((x) => BOX.every((k) => hasValue(x.row.values[k])));
  const partial = rows.filter((x) => !complete.includes(x) && BOX.some((k) => hasValue(x.row.values[k])));
  const nKey = r.request.metrics.find((k) => !BOX.includes(k));
  const option: Option = {
    ...baseOption(ctx),
    grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
    xAxis: categoryAxis(ctx, complete.map((x) => x.label), {
      axisLabel: complete.length > 6 ? { rotate: 35, width: 110, overflow: "truncate", fontSize: 10 } : { width: 90, overflow: "break" },
    }),
    yAxis: valueAxis(ctx, "minutes", "minutes"),
    series: [
      {
        type: "boxplot",
        boxWidth: [14, 40],
        itemStyle: { color: ctx.tokens.sequential_blue[0], borderColor: categorical(ctx.tokens, 0), borderWidth: 1.5 },
        data: complete.map((x) => ({
          value: BOX.map((k) => x.row.values[k].value),
          tip: [
            `<strong>${esc(x.label)}</strong>`,
            ...BOX.map((k) => `${esc(metricMeta(r, k)?.display_name ?? k)}: ${esc(cellText(x.row.values[k]))}`),
            `n = ${esc(nText(nKey ? x.row.values[nKey] : x.row.values[BOX[2]]))}`,
            `<span class="tt-note">Whiskers are P10 and P90, not minimum and maximum.</span>`,
          ].join("<br/>"),
          itemStyle: { opacity: dim(ctx, d, x.value) },
        })),
      },
    ],
  };
  const notes = ["Box: P25 to P75 with the median; whiskers: P10 to P90. All computed from eligible detail rows."];
  const e = emptyNote(r, ctx.registry);
  if (e) notes.push(e);
  if (partial.length) notes.push(`Box not drawn for ${groupPhrase(partial.map((x) => x.label), ctx.registry.dimensions[d]?.label)}: P10 and P90 need at least 30 records; see the table view.`);
  const withheld = rows.filter((x) => isWithheld(x.row.values[BOX[2]])).length;
  const w = withheldNote(withheld);
  if (w) notes.push(w);
  return {
    option,
    height: 280,
    categories: { dimension: d, values: complete.map((x) => x.value) },
    footnotes: notes,
    summary: `${visual.title}: ${complete.map((x) => `${x.label} median ${cellText(x.row.values.tat_median_minutes)}`).join("; ")}.`,
  };
}

// ------------------------------------------------------------------------- hour profile (line)
function hourProfile(visual: Visual, ctx: ChartContext): BuiltChart {
  const r = resultsOf(visual)[0];
  const m = r.request.metrics[0];
  const rows = rowsWithCategory(r);
  const option: Option = {
    ...baseOption(ctx),
    tooltip: { ...baseOption(ctx).tooltip, trigger: "item" },
    grid: { left: 8, right: 16, top: 14, bottom: 8, containLabel: true },
    xAxis: categoryAxis(ctx, rows.map((x) => x.label.slice(0, 2)), { boundaryGap: false, name: "hour", nameTextStyle: { fontSize: 10 }, axisLabel: { interval: 1, fontSize: 10 } }),
    yAxis: valueAxis(ctx, "count"),
    series: [
      {
        type: "line",
        symbol: "circle",
        symbolSize: 8,
        lineStyle: { width: 2, color: categorical(ctx.tokens, 0) },
        itemStyle: { color: categorical(ctx.tokens, 0), borderColor: "#ffffff", borderWidth: 2 },
        data: rows.map((x) => {
          const cell = x.row.values[m];
          return { value: hasValue(cell) ? cell.value : null, tip: tip(ctx, r, x.row, m, x.label) };
        }),
      },
    ],
  };
  return {
    option,
    height: 240,
    categories: null,
    footnotes: [withheldNote(rows.filter((x) => isWithheld(x.row.values[m])).length, "hour")].filter(Boolean) as string[],
    summary: `${visual.title}: ${metricMeta(r, m)?.display_name} for each of 24 hours.`,
  };
}

// ------------------------------------------------------------------------- funnel (steps)
function funnel(visual: Visual, ctx: ChartContext): BuiltChart {
  const r = resultsOf(visual)[0];
  const m = r.request.metrics[0];
  const rows = rowsWithCategory(r);
  const option: Option = {
    ...baseOption(ctx),
    grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
    xAxis: { ...valueAxis(ctx, "count"), show: false },
    yAxis: categoryAxis(ctx, rows.map((x) => x.label), { inverse: true }),
    series: [
      {
        type: "bar",
        barMaxWidth: 18,
        itemStyle: { color: ctx.tokens.sequential_blue[4], borderRadius: [0, 4, 4, 0] },
        label: { show: true, position: "right", fontSize: 10, color: neutral(ctx.tokens, "text"), formatter: (p: { dataIndex: number }) => cellText(rows[p.dataIndex].row.values[m]) },
        data: rows.map((x, i) => {
          const cell = x.row.values[m];
          return {
            value: hasValue(cell) ? cell.value : null,
            tip: tip(ctx, r, x.row, m, `Step ${i + 1}: ${x.label}`),
            itemStyle: { color: ctx.tokens.sequential_blue[Math.min(6, 2 + i)] },
          };
        }),
      },
    ],
  };
  return {
    option,
    height: 36 + rows.length * 30,
    categories: null,
    footnotes: ["Pipeline accounting for the whole definition, shown exactly."],
    summary: `${visual.title}: ${rows.map((x) => `${x.label} ${cellText(x.row.values[m])}`).join("; ")}.`,
  };
}

export function buildChart(visual: Visual, ctx: ChartContext): BuiltChart | null {
  if (!resultsOf(visual).length) return null;
  switch (visual.visual) {
    case "column":
      return barChart(visual, ctx, false);
    case "horizontal_bar":
      return barChart(visual, ctx, true);
    case "donut":
      return donut(visual, ctx);
    case "stacked_bar":
      return stacked(visual, ctx);
    case "heatmap":
      return heatmap(visual, ctx);
    case "scatter":
      return scatter(visual, ctx);
    case "histogram":
      return histogram(visual, ctx);
    case "box_plot":
      return boxPlot(visual, ctx);
    case "hour_profile":
      return hourProfile(visual, ctx);
    case "funnel":
      return funnel(visual, ctx);
    default:
      return null; // kpi, table and stage_bar are drawn as HTML
  }
}
