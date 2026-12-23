// Grounded answers from an interpretation and the published evidence files.
// Rule: every number in an answer is an evidence object's `display` or `n` (or a public
// metadata count, listed as such). Nothing is computed: groups are only ORDERED by their
// published values, withheld groups are listed by label and never ranked, and no difference,
// ratio or estimate is formed.
import type { Manifest, Registry } from "../data/types";
import { groupPhrase } from "../lib/present";
import type { ActiveFilter } from "../lib/filters";
import { normalize } from "./normalize";
import type { ValueHit } from "./parse";
import type { AskContext, Interpretation } from "./resolve";
import { contextFrom } from "./resolve";
import type { AskRegistry, BundleResult, EvidenceBundle, EvidenceObject, Intent, PublishedBundle, UnavailableCell, VisualRef } from "./types";

export interface AnswerGroup {
  label: string;
  /** The evidence object's published value and unit (used only to draw bar lengths). */
  value: number | null;
  unit: string;
  display: string;
  n: number | null;
  statusLabel?: string | null;
  status?: string | null;
  target?: string | null;
  /** How the target is named in the answer ("illustrative target" by default). */
  targetName?: string;
}

export interface MetaEvidence {
  label: string;
  value: string;
  source: string;
}

export interface Answer {
  id: number;
  question: string;
  kind: "answer" | "clarify" | "decline";
  reason?: string;
  intentKey?: string;
  intentLabel?: string;
  classLabel?: string;
  headline: string;
  groups: AnswerGroup[];
  points: string[];
  interpretation?: string;
  limitations: string[];
  evidence: EvidenceObject[];
  metadata: MetaEvidence[];
  withheld: string[];
  chart: { product: string; visual: string; filter: ActiveFilter | null } | null;
  /** Small visual drawn from the answer's own evidence: bars, a stage split or a share meter. */
  visual: "bars" | "stages" | "meter" | null;
  dashboard: { product: string; visual: string; filter: ActiveFilter | null } | null;
  options: { label: string; question: string }[];
  sources: string[];
  steps: string[];
  log: { label: string; value: string }[];
  statistic?: string;
  definition?: string | null;
  causal: boolean;
  contextUsed: boolean;
  corrected: { from: string; to: string }[];
  /** Context the next question may use (memory only). */
  context: AskContext | null;
}

export interface ComposeData {
  ask: AskRegistry;
  registry: Registry;
  manifest: Manifest;
  bundles: Map<string, EvidenceBundle>;
}

// ----------------------------------------------------------------------------- evidence access
export function bundleKey(ref: VisualRef): string {
  return `${ref.product}/${ref.visual}`;
}

/** Restore the per-object context the export stores once per result. */
export function hydrateBundle(b: PublishedBundle, registry: Registry): EvidenceBundle {
  return {
    ...b,
    results: b.results.map((r) => ({
      ...r,
      evidence: r.evidence.map((e) => ({
        ...e,
        unit: registry.metrics[e.metric]?.unit ?? "",
        filters: r.filter ? { [r.filter.dimension]: [r.filter.value] } : {},
        quality_context: r.quality_context,
        limitations: r.limitations,
        data_tier: r.data_tier,
      })),
    })),
  };
}

const fmtN = (n: number | null | undefined) => (typeof n === "number" ? n.toLocaleString("en-US") : "–");
const sameValue = (a: unknown, b: unknown) => String(a) === String(b);

function baseResults(b: EvidenceBundle, series: string | null, filter: ValueHit | null): BundleResult[] {
  return b.results.filter(
    (r) =>
      (series === null || r.series === series) &&
      (filter ? r.filter?.dimension === filter.dimension && sameValue(r.filter.value, filter.code) : r.filter === null),
  );
}

function headlineItem(r: BundleResult, metric: string): EvidenceObject | undefined {
  return (
    r.evidence.find((e) => e.metric === metric && e.scope === "row" && !Object.keys(e.dimensions).length) ??
    r.evidence.find((e) => e.metric === metric && e.scope === "total")
  );
}

function headlineUnavailable(r: BundleResult, metric: string): UnavailableCell | undefined {
  return r.unavailable.find((u) => u.metric === metric && !Object.keys(u.dimensions).length);
}

function totalItem(r: BundleResult, metric: string): EvidenceObject | undefined {
  return r.evidence.find((e) => e.metric === metric && e.scope === "total");
}

function rowLabel(dims: Record<string, string>, order?: string[]): string {
  const keys = order ? order.filter((k) => k in dims) : Object.keys(dims);
  return keys.map((k) => dims[k]).join(" · ");
}

// ----------------------------------------------------------------------------- wording
function lcFirst(s: string): string {
  return s.length > 1 && s[1] === s[1].toLowerCase() ? s[0].toLowerCase() + s.slice(1) : s;
}
function ucFirst(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

const STAT_WORDS: Record<string, string> = {
  tat_median_minutes: "median",
  tat_p90_minutes: "P90",
  tat_p10_minutes: "P10",
  tat_p25_minutes: "P25",
  tat_p75_minutes: "P75",
  tat_mean_minutes: "mean",
};

function definitionName(registry: Registry, code: string | null | undefined): string {
  if (!code) return "";
  return registry.parameters.tat_definitions[code]?.display_name ?? registry.parameters.pathways[code]?.display_name ?? code;
}

function metricName(registry: Registry, metric: string): string {
  return registry.metrics[metric]?.display_name ?? metric;
}

/** "median ED length of stay", "admitted share", "excluded volume". */
function subject(registry: Registry, metric: string, defCode: string | null): string {
  const word = STAT_WORDS[metric];
  if (word && defCode) return `${word} ${lcFirst(definitionName(registry, defCode))}`;
  return lcFirst(metricName(registry, metric));
}

function unitOf(registry: Registry, metric: string): string {
  return registry.metrics[metric]?.unit ?? "";
}

function words(registry: Registry, metric: string) {
  const unit = unitOf(registry, metric);
  if (unit === "minutes") return { more: "a longer", most: "longest", less: "a shorter", least: "shortest", count: false };
  if (unit === "share") return { more: "a higher", most: "highest", less: "a lower", least: "lowest", count: false };
  return { more: "more", most: "most", less: "fewer", least: "fewest", count: true };
}

function targetText(e: EvidenceObject): string | null {
  const c = e.comparison;
  if (!c || !c.target_code || c.threshold === null || c.threshold === undefined) return null;
  return `Illustrative target ${c.threshold.toLocaleString("en-US")} min`;
}

function groupOf(label: string, e: EvidenceObject): AnswerGroup {
  return {
    label,
    value: e.value,
    unit: e.unit,
    display: e.display,
    n: e.sample_size,
    status: e.comparison?.target_code ? e.comparison.status : null,
    statusLabel: e.comparison?.target_code ? e.comparison.status_label : null,
    target: targetText(e),
  };
}

// ----------------------------------------------------------------------------- composition
interface Ctx {
  data: ComposeData;
  interp: Extract<Interpretation, { kind: "answer" }>;
  intent: Intent;
  metric: string;
  evidence: EvidenceObject[];
  withheld: string[];
  limitations: string[];
  queryIds: Set<string>;
  withheldCount: number;
}

function use(ctx: Ctx, ...items: (EvidenceObject | undefined)[]) {
  for (const e of items) {
    if (!e || ctx.evidence.includes(e)) continue;
    ctx.evidence.push(e);
    ctx.queryIds.add(e.source_query_id);
  }
}

function sourceBundle(ctx: Ctx): EvidenceBundle {
  const b = ctx.data.bundles.get(bundleKey(ctx.intent.source!));
  if (!b) throw new Error(`Evidence for ${bundleKey(ctx.intent.source!)} is not available`);
  return b;
}

function seriesFor(ctx: Ctx, b: EvidenceBundle): string | null {
  if (ctx.intent.group_by === "series") return null;
  const code = ctx.interp.definition ? ctx.intent.definitions?.[ctx.interp.definition] : undefined;
  if (code && b.results.some((r) => r.series === code)) return code;
  return null;
}

function mainResult(ctx: Ctx): BundleResult | undefined {
  const b = sourceBundle(ctx);
  const series = seriesFor(ctx, b);
  const pool = baseResults(b, series, ctx.interp.filter);
  return pool[0] ?? baseResults(b, series, null)[0];
}

function defCodeOf(ctx: Ctx, r: BundleResult | undefined): string | null {
  return r?.definition ?? (ctx.interp.definition ? (ctx.intent.definitions?.[ctx.interp.definition] ?? null) : null);
}

function forFilter(r: BundleResult | undefined): string {
  return r?.filter ? ` for ${r.filter.label}` : "";
}

function withheldFor(ctx: Ctx, r: BundleResult, metric: string) {
  const u = r.unavailable.filter((x) => x.metric === metric && x.status === "suppressed");
  ctx.withheldCount += u.length;
  return u;
}

/** ", within the 120 min illustrative target" (status and threshold from the evidence object). */
function targetClause(e: EvidenceObject): string {
  const c = e.comparison;
  if (!c?.target_code || !c.status_label || c.threshold === null || c.threshold === undefined) return "";
  const word = c.status_label.toLowerCase().replace(/\s*target$/, "");
  return `, ${word} the ${c.threshold.toLocaleString("en-US")} min illustrative target`;
}

function lookupHeadline(ctx: Ctx, e: EvidenceObject, subj: string, scope: string, against?: EvidenceObject): string {
  const unit = unitOf(ctx.data.registry, e.metric);
  const vs = against ? `; all records: ${against.display}` : "";
  if (unit === "minutes") return `The ${subj}${scope} is ${e.display} (n = ${fmtN(e.sample_size)})${targetClause(e)}${vs}.`;
  if (unit === "share") return `${ucFirst(subj)}${scope}: ${e.display} (n = ${fmtN(e.sample_size)})${vs}.`;
  return `${ucFirst(subj)}${scope}: ${e.display}${vs}.`;
}

type Partial = Pick<Answer, "headline" | "groups" | "points"> & { interpretationExtra?: string };

function withheldAnswer(ctx: Ctx, label: string, status: string, broader?: EvidenceObject, broaderLabel?: string): Partial {
  const R = ctx.data.ask.responses;
  if (status === "no_data") return { headline: R.no_data.replace("{group}", label), groups: [], points: [] };
  if (status !== "suppressed") {
    return {
      headline: R.below_display_min_n.replace("{metric}", ucFirst(subject(ctx.data.registry, ctx.metric, null))).replace("{group}", label),
      groups: [],
      points: [],
    };
  }
  ctx.withheld.push(label);
  const groups: AnswerGroup[] = [];
  if (broader) {
    use(ctx, broader);
    groups.push(groupOf(broaderLabel ?? "All groups", broader));
  }
  return {
    headline: R.withheld,
    groups,
    points: broader ? ["A broader grouping is shown instead."] : [],
  };
}

function tplLookup(ctx: Ctx): Partial {
  const r = mainResult(ctx);
  if (!r) return { headline: ctx.data.ask.responses.not_understood, groups: [], points: [] };
  const def = defCodeOf(ctx, r);
  const e = headlineItem(r, ctx.metric);
  if (!e) {
    const u = headlineUnavailable(r, ctx.metric);
    const base = baseResults(sourceBundle(ctx), r.series, null)[0];
    return withheldAnswer(ctx, r.filter?.label ?? "this view", u?.status ?? "no_data", base ? headlineItem(base, ctx.metric) : undefined, "All records");
  }
  use(ctx, e);
  const groups: AnswerGroup[] = [];
  const metrics = [...new Set([...Object.values(ctx.intent.statistics ?? {}), ...(ctx.intent.context_metrics ?? [])])];
  for (const m of metrics) {
    const item = headlineItem(r, m);
    if (item) {
      use(ctx, item);
      groups.push(groupOf(ucFirst(subject(ctx.data.registry, m, def)), item));
    } else if (headlineUnavailable(r, m)?.status === "suppressed") ctx.withheld.push(ucFirst(subject(ctx.data.registry, m, def)));
  }
  for (const extra of ctx.intent.also ?? []) {
    const b = ctx.data.bundles.get(bundleKey(extra));
    const er = b ? baseResults(b, extra.series ?? null, null)[0] : undefined;
    for (const m of extra.metrics ?? []) {
      const item = er ? headlineItem(er, m) : undefined;
      if (!item) continue;
      use(ctx, item);
      const d = er?.definition ? ` (${lcFirst(definitionName(ctx.data.registry, er.definition))})` : "";
      groups.push(groupOf(`${metricName(ctx.data.registry, m)}${d}`, item));
    }
  }
  return { headline: lookupHeadline(ctx, e, subject(ctx.data.registry, ctx.metric, def), forFilter(r)), groups, points: [] };
}

interface Entry {
  label: string;
  code: string | number | null;
  item?: EvidenceObject;
  status: string;
}

function entries(ctx: Ctx): { entries: Entry[]; total?: EvidenceObject; totalLabel: string; def: string | null } {
  const b = sourceBundle(ctx);
  const { intent, metric } = ctx;
  if (intent.group_by === "series") {
    const out = baseResults(b, null, ctx.interp.filter).map((r) => {
      const item = headlineItem(r, metric);
      const u = item ? undefined : headlineUnavailable(r, metric);
      if (u?.status === "suppressed") ctx.withheldCount++;
      return { label: definitionName(ctx.data.registry, r.definition ?? r.series), code: r.series, item, status: item ? "shown" : (u?.status ?? "no_data") };
    });
    return { entries: out, totalLabel: "All records", def: null };
  }
  if (intent.via_slices) {
    const out = b.results
      .filter((r) => r.filter?.dimension === intent.dimension)
      .map((r) => {
        const item = headlineItem(r, metric);
        const u = item ? undefined : headlineUnavailable(r, metric);
        if (u?.status === "suppressed") ctx.withheldCount++;
        return { label: r.filter!.label, code: r.filter!.value, item, status: item ? "shown" : (u?.status ?? "no_data") };
      });
    const base = baseResults(b, null, null)[0];
    return { entries: out, total: base ? headlineItem(base, metric) : undefined, totalLabel: "All records", def: base?.definition ?? null };
  }
  const r = mainResult(ctx)!;
  const dim = intent.dimension!;
  const order = [dim, ...(intent.group_dimension ? [intent.group_dimension] : [])];
  const shown: Entry[] = r.evidence
    .filter((e) => e.metric === metric && e.scope === "row" && dim in e.dimensions)
    .map((e) => ({ label: rowLabel(e.dimensions, order), code: e.dimension_values[dim], item: e, status: "shown" }));
  const hidden: Entry[] = r.unavailable
    .filter((u) => u.metric === metric && dim in u.dimensions)
    .map((u) => ({ label: rowLabel(u.dimensions, order), code: u.dimension_values[dim], status: u.status }));
  withheldFor(ctx, r, metric);
  return { entries: [...shown, ...hidden], total: totalItem(r, metric), totalLabel: r.filter ? `All records, ${r.filter.label}` : "All records", def: r.definition };
}

/** Row labels of open dimensions (care units, tests, hours) named in the question. */
function labelMatches(ctx: Ctx, list: Entry[]): Entry[] {
  const q = ` ${normalize(ctx.interp.parsed.text)} `;
  const hits = list.filter((e) => {
    const l = normalize(e.label);
    return l.length >= 4 && q.includes(` ${l} `);
  });
  const longest = Math.max(0, ...hits.map((h) => h.label.length));
  return hits.filter((h) => h.label.length === longest);
}

function tplBreakdown(ctx: Ctx): Partial {
  const { interp, intent, metric, data } = ctx;
  const { entries: all, total, totalLabel, def: rdef } = entries(ctx);
  const def = rdef ?? defCodeOf(ctx, undefined);
  const subj = subject(data.registry, metric, def);
  const w = words(data.registry, metric);
  const c = interp.concepts;

  let named = interp.groupValues.length
    ? all.filter((e) => interp.groupValues.some((v) => sameValue(v.code, e.code)))
    : [];
  if (!named.length && !interp.groupValues.length && intent.dimension && !intent.group_by) named = labelMatches(ctx, all);

  // One named group: a lookup on that row (withheld rows say so, with the broader total).
  if (named.length === 1) {
    const e = named[0];
    if (!e.item) return withheldAnswer(ctx, e.label, e.status, total, totalLabel);
    use(ctx, e.item);
    const groups = [groupOf(e.label, e.item)];
    if (total && total !== e.item) {
      use(ctx, total);
      groups.push(groupOf(totalLabel, total));
    }
    return { headline: lookupHeadline(ctx, e.item, subj, ` for ${e.label}`, total && total !== e.item ? total : undefined), groups, points: [] };
  }

  const asksComparison = c.has("rank") || c.has("compare") || interp.direction !== null || named.length > 1;
  // No group named and no comparison asked: the overall figure (e.g. collection to last result).
  if (!asksComparison && !w.count && intent.dimension && !c.has(intent.dimension) && total && !intent.via_slices) {
    use(ctx, total);
    return { headline: lookupHeadline(ctx, total, subj, ""), groups: [groupOf(totalLabel, total)], points: [] };
  }

  // A count broken down with no ranking asked: the total and its composition ("excluded and why").
  if (w.count && total && !named.length && !c.has("rank") && interp.direction === null) {
    const parts = all.filter((e) => e.item && !(e.code === null && e.item.value === 0)).sort((a, b) => b.item!.value - a.item!.value);
    for (const e of all) if (e.status === "suppressed" && !ctx.withheld.includes(e.label)) ctx.withheld.push(e.label);
    use(ctx, total, ...parts.map((e) => e.item));
    const dimLabel = (data.registry.dimensions[intent.dimension ?? ""]?.label ?? "group").toLowerCase();
    return {
      headline: `${ucFirst(subj)}: ${total.display}. By ${dimLabel}: ${parts.map((e) => `${e.label} (${e.item!.display})`).join("; ")}.`,
      groups: [...parts.map((e) => groupOf(e.label, e.item!)), groupOf(totalLabel, total)],
      points: [],
    };
  }

  const pool = (named.length > 1 ? named : all).filter((e) => e.item);
  for (const e of all) if (e.status === "suppressed" && !ctx.withheld.includes(e.label)) ctx.withheld.push(e.label);
  const asc = interp.direction === "asc";
  const sorted = [...pool].sort((a, b) => (asc ? a.item!.value - b.item!.value : b.item!.value - a.item!.value));
  if (!sorted.length) {
    return { headline: "Every group of this view is withheld under the public small-cell disclosure policy.", groups: [], points: [] };
  }
  const limit = sorted.length > 10 ? 8 : sorted.length;
  const shown = sorted.slice(0, limit);
  use(ctx, ...shown.map((e) => e.item));
  const groups = shown.map((e) => groupOf(e.label, e.item!));
  const [a, b] = sorted;
  let headline: string;
  if (b && a.item!.value === b.item!.value) {
    headline = `${a.label} and ${b.label} share the ${asc ? w.least : w.most} ${subj} (${a.item!.display}).`;
  } else if (sorted.length === 2 || named.length === 2) {
    headline = `${a.label} has ${asc ? w.less : w.more} ${subj} (${a.item!.display}) than ${b.label} (${b.item!.display}).`;
  } else if (c.has("rank") || interp.direction !== null) {
    headline = `${a.label} has the ${asc ? w.least : w.most} ${subj}: ${a.item!.display}${w.count ? "" : ` (n = ${fmtN(a.item!.sample_size)})`}.`;
  } else {
    const lo = sorted[sorted.length - 1];
    use(ctx, lo.item);
    headline = `The ${subj} ranges from ${lo.item!.display} for ${lo.label} to ${a.item!.display} for ${a.label} across the groups shown.`;
  }
  const points: string[] = [];
  if (sorted.length > limit) points.push(`Showing ${limit} of ${sorted.length} groups; the chart and dashboard show all of them.`);
  const dimension = data.registry.dimensions[intent.dimension ?? ""]?.label;
  const R = data.ask.responses;
  const noData = all.filter((e) => e.status === "no_data").map((e) => e.label);
  if (noData.length) points.push(R.no_data_groups.replace("{groups}", groupPhrase(noData, dimension)));
  const small = all.filter((e) => e.status === "withheld_below_display_min_n").map((e) => e.label);
  if (small.length) points.push(R.below_display_min_n_groups.replace("{groups}", groupPhrase(small, dimension)));
  return { headline, groups, points };
}

function tplDistribution(ctx: Ctx): Partial {
  const { intent, interp, data } = ctx;
  const r = mainResult(ctx);
  if (!r) return { headline: data.ask.responses.not_understood, groups: [], points: [] };
  const def = r.definition;
  const stats = intent.statistics ?? {};
  const dim = intent.dimension ?? "";
  const one = interp.groupValues[0];
  const pick = (m: string) =>
    one
      ? r.evidence.find((e) => e.metric === m && e.scope === "row" && sameValue(e.dimension_values[dim], one.code))
      : totalItem(r, m) ?? headlineItem(r, m);
  if (one && !pick(stats.median)) {
    const u = r.unavailable.find((x) => x.metric === stats.median && sameValue(x.dimension_values[dim], one.code));
    return withheldAnswer(ctx, u ? rowLabel(u.dimensions) : one.code, u?.status ?? "no_data", totalItem(r, stats.median), "All records");
  }
  const label: Record<string, string> = { p10: "P10", p25: "P25 (lower quartile)", median: "Median", p75: "P75 (upper quartile)", p90: "P90", count_stat: "Eligible n" };
  const groups: AnswerGroup[] = [];
  for (const [k, m] of Object.entries(stats)) {
    const e = pick(m);
    if (!e) continue;
    use(ctx, e);
    groups.push({ ...groupOf(label[k] ?? metricName(data.registry, m), e), n: k === "count_stat" ? null : e.sample_size });
  }
  const med = pick(stats.median);
  const p90 = pick(stats.p90);
  const p10 = pick(stats.p10);
  const scope = one ? ` for ${groups.length ? rowLabel(med!.dimensions) : one.code}` : "";
  let headline = `${ucFirst(lcFirst(definitionName(data.registry, def)))}${scope}: median ${med?.display ?? "withheld"}`;
  headline += p90 ? `, P90 ${p90.display}` : "";
  headline += med ? ` (n = ${fmtN(med.sample_size)}).` : ".";
  const points: string[] = [];
  if (med && p90 && p10) {
    const upper = p90.value - med.value;
    const lower = med.value - p10.value;
    points.push(
      upper > 1.5 * lower
        ? `The distribution is right-skewed: the slowest tenth (P90 ${p90.display}) sits much further above the median than the fastest tenth (P10 ${p10.display}) sits below it.`
        : `The distribution is fairly balanced around the median (P10 ${p10.display}, P90 ${p90.display}).`,
    );
  } else if (med && p90) {
    points.push(`The P90 (${p90.display}) shows how long the slowest tenth takes, against a median of ${med.display}.`);
  }
  return { headline, groups, points };
}

function tplTarget(ctx: Ctx): Partial {
  const { intent, interp, data } = ctx;
  const r = mainResult(ctx);
  if (!r) return { headline: data.ask.responses.not_understood, groups: [], points: [] };
  const def = r.definition;
  const stats = intent.statistics ?? {};
  const share = headlineItem(r, stats.share);
  const groups: AnswerGroup[] = [];
  const points: string[] = [];
  for (const k of ["share", "median", "p90"]) {
    const e = stats[k] ? headlineItem(r, stats[k]) : undefined;
    if (!e) continue;
    use(ctx, e);
    groups.push(groupOf(ucFirst(subject(data.registry, stats[k], def)), e));
  }
  const pop = def?.startsWith("ED_") ? "ED stays" : "specimens";
  const chosen = interp.statistic !== "share" ? headlineItem(r, stats[interp.statistic]) : undefined;
  let headline: string;
  if (chosen && chosen.comparison?.target_code) {
    headline = `The ${subject(data.registry, chosen.metric, def)}${forFilter(r)} (${chosen.display}) is ${(chosen.comparison.status_label ?? "").toLowerCase()} against its illustrative target.`;
  } else if (share) {
    headline = `${share.display} of eligible ${pop}${forFilter(r)} were within ${def?.startsWith("LAB_") ? "their priority's" : "the"} illustrative target (n = ${fmtN(share.sample_size)}).`;
  } else {
    const u = headlineUnavailable(r, stats.share);
    return withheldAnswer(ctx, r.filter?.label ?? "this view", u?.status ?? "no_data");
  }
  if (groups.some((g) => !g.status) && def?.startsWith("LAB_") && !r.filter) {
    points.push("Lab illustrative targets are set per priority, so the overall median has no single target; ask about STAT or routine for a target status.");
  }
  return { headline, groups, points };
}

function tplTargetStatus(ctx: Ctx): Partial {
  const { intent, interp, data } = ctx;
  const r = mainResult(ctx);
  if (!r) return { headline: data.ask.responses.not_understood, groups: [], points: [] };
  const order = [intent.dimension!, ...(intent.group_dimension ? [intent.group_dimension] : [])];
  const rows = r.evidence.filter((e) => e.metric === ctx.metric && e.scope === "row" && e.comparison?.target_code);
  withheldFor(ctx, r, ctx.metric);
  for (const u of r.unavailable.filter((x) => x.metric === ctx.metric && x.status === "suppressed")) ctx.withheld.push(rowLabel(u.dimensions, order));
  const want = interp.concepts.has("within") && !interp.concepts.has("outside") ? "within_target" : "outside_target";
  const hits = rows.filter((e) => e.comparison?.status === want);
  use(ctx, ...rows);
  const groups = rows.map((e) => groupOf(rowLabel(e.dimensions, order), e));
  const what = want === "outside_target" ? "outside" : "within";
  const headline = hits.length
    ? `${what === "outside" ? "Outside" : "Within"} their illustrative target on the ${subject(data.registry, ctx.metric, r.definition)}: ${hits.map((e) => rowLabel(e.dimensions, order)).join(", ")}.`
    : `No shown group is ${what} its illustrative target on the ${subject(data.registry, ctx.metric, r.definition)}.`;
  return { headline, groups, points: [] };
}

function tplMilestones(ctx: Ctx): Partial {
  const { interp, data, metric } = ctx;
  const b = sourceBundle(ctx);
  const code = interp.definition ? ctx.intent.definitions?.[interp.definition] : undefined;
  const results = baseResults(b, code ?? null, interp.filter).length ? baseResults(b, code ?? null, interp.filter) : baseResults(b, code ?? null, null);
  if (code) {
    const r = results[0];
    const e = r ? headlineItem(r, metric) : undefined;
    if (!r || !e) return withheldAnswer(ctx, definitionName(data.registry, code), r ? (headlineUnavailable(r, metric)?.status ?? "no_data") : "no_data");
    use(ctx, e);
    const groups = [groupOf(ucFirst(subject(data.registry, metric, code)), e)];
    for (const m of Object.values(ctx.intent.statistics ?? {})) {
      const item = headlineItem(r, m);
      if (item && item !== e) {
        use(ctx, item);
        groups.push(groupOf(ucFirst(subject(data.registry, m, code)), item));
      }
    }
    return { headline: lookupHeadline(ctx, e, subject(data.registry, metric, code), forFilter(r)), groups, points: [] };
  }
  const groups: AnswerGroup[] = [];
  for (const r of results) {
    const e = headlineItem(r, metric);
    if (!e) continue;
    use(ctx, e);
    groups.push(groupOf(definitionName(data.registry, r.definition ?? r.series), e));
  }
  return {
    headline: `ED milestones measured from arrival, each from its own eligible stays (${STAT_WORDS[metric] ?? "value"} shown)${forFilter(results[0])}:`,
    groups,
    points: [],
  };
}

function tplBottleneck(ctx: Ctx): Partial {
  const { intent, data } = ctx;
  const r = mainResult(ctx);
  if (!r) return { headline: data.ask.responses.not_understood, groups: [], points: [] };
  const stats = intent.statistics ?? {};
  const shares = r.evidence.filter((e) => e.metric === stats.share && e.scope === "row").sort((a, b) => b.value - a.value);
  withheldFor(ctx, r, stats.share);
  if (!shares.length) return withheldAnswer(ctx, r.filter?.label ?? "this pathway", r.unavailable.length ? "suppressed" : "no_data");
  const means = r.evidence.filter((e) => e.metric === stats.mean && e.scope === "row");
  const top = shares[0];
  const topMean = means.find((m) => rowLabel(m.dimensions) === rowLabel(top.dimensions));
  use(ctx, ...shares, ...means);
  const paths = r.evidence.find((e) => e.metric === stats.count_stat);
  use(ctx, paths);
  const pathway = lcFirst(definitionName(data.registry, r.definition));
  const groups = shares.map((s) => {
    const m = means.find((x) => rowLabel(x.dimensions) === rowLabel(s.dimensions));
    return { ...groupOf(rowLabel(s.dimensions), s), display: `${s.display} of pathway time${m ? ` (mean ${m.display})` : ""}` };
  });
  const headline = `Most measurable elapsed time on the ${pathway}${forFilter(r)} occurs in ${lcFirst(rowLabel(top.dimensions))}: ${top.display} of mean pathway time${topMean ? ` (mean ${topMean.display})` : ""}, across ${fmtN(paths?.value ?? top.sample_size)} complete paths.`;
  return { headline, groups, points: [] };
}

function tplRankWithin(ctx: Ctx): Partial {
  const { intent, interp, data, metric } = ctx;
  const r = mainResult(ctx);
  if (!r) return { headline: data.ask.responses.not_understood, groups: [], points: [] };
  const gdim = intent.group_dimension!;
  const dim = intent.dimension!;
  const only = interp.values.filter((v) => v.dimension === gdim);
  const rows = r.evidence.filter((e) => e.metric === metric && e.scope === "row" && dim in e.dimensions && gdim in e.dimensions);
  const asc = interp.direction === "asc";
  const byGroup = new Map<string, EvidenceObject[]>();
  for (const e of rows) {
    if (only.length && !only.some((v) => sameValue(v.code, e.dimension_values[gdim]))) continue;
    const g = e.dimensions[gdim];
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g)!.push(e);
  }
  const hidden = withheldFor(ctx, r, metric).length;
  const groups: AnswerGroup[] = [];
  const parts: string[] = [];
  for (const [g, list] of byGroup) {
    list.sort((a, b) => (asc ? a.value - b.value : b.value - a.value));
    const top = list.slice(0, 3);
    use(ctx, ...top);
    for (const e of top) groups.push(groupOf(`${g} · ${e.dimensions[dim]}`, e));
    parts.push(`${g} ${top[0].dimensions[dim]} (${top[0].display})`);
  }
  const headline = `${asc ? "Fastest" : "Slowest"} collection hour by priority, ${STAT_WORDS[metric] ?? ""} time to first result: ${parts.join("; ")}.`;
  const points = hidden ? [`${hidden} hour cells are withheld under the public disclosure policy and are not ranked.`] : [];
  return { headline, groups, points };
}

function tplProfile(ctx: Ctx): Partial {
  const r = mainResult(ctx);
  if (!r) return { headline: ctx.data.ask.responses.not_understood, groups: [], points: [] };
  const first = headlineItem(r, ctx.metric);
  const rest = r.evidence.filter((e) => e.scope === "row" && !Object.keys(e.dimensions).length && e !== first);
  const items = [first, ...rest].filter((e): e is EvidenceObject => !!e);
  use(ctx, ...items);
  const groups = items.map((e) => groupOf(metricName(ctx.data.registry, e.metric), e));
  const headline = items.map((e) => `${metricName(ctx.data.registry, e.metric)}: ${e.display}`).join("; ") + `${forFilter(r)}.`;
  return { headline, groups, points: [] };
}

function tplChartOnly(ctx: Ctx): Partial {
  return { headline: ctx.intent.interpretation ?? ctx.intent.label, groups: [], points: [] };
}

const VISUALS: Record<string, Answer["visual"]> = {
  breakdown: "bars",
  distribution: "bars",
  target: "meter",
  target_status: "bars",
  milestones: "bars",
  bottleneck: "stages",
  rank_within: "bars",
};

const TEMPLATES: Record<string, (ctx: Ctx) => Partial> = {
  lookup: tplLookup,
  breakdown: tplBreakdown,
  distribution: tplDistribution,
  target: tplTarget,
  target_status: tplTargetStatus,
  milestones: tplMilestones,
  bottleneck: tplBottleneck,
  rank_within: tplRankWithin,
  profile: tplProfile,
  chart_only: tplChartOnly,
};

// ----------------------------------------------------------------------------- knowledge
const PLACEHOLDER = /\{(ev|n|list|meta):([^{}]+)\}/g;
const REF = /^([a-z_]+)\/([a-z0-9_]+)(?:@([A-Z0-9_]+))?:([a-z0-9_]+)(?:\|([a-z_]+)=([^|]+))?$/;

export function knowledgeRefs(intent: Intent): VisualRef[] {
  const out: VisualRef[] = [];
  for (const t of [intent.answer ?? "", ...(intent.points ?? [])]) {
    for (const m of t.matchAll(PLACEHOLDER)) {
      if (m[1] === "meta") continue;
      const r = REF.exec(m[2]);
      if (r && !out.some((o) => o.product === r[1] && o.visual === r[2])) out.push({ product: r[1], visual: r[2] });
    }
  }
  return out;
}

function metaValue(key: string, data: ComposeData): { value: string; label: string; source: string } | null {
  const { registry: reg, manifest: man, ask } = data;
  const p = man.pipeline;
  const a = man.disclosure.audit;
  const n = (x: number | undefined) => fmtN(x ?? null);
  const table: Record<string, [string, string, string]> = {
    min_cell: [String(reg.disclosure.public_min_cell_size), "Public minimum cell size", "registry.json"],
    metrics_count: [n(reg.counts.metrics), "Governed metrics", "registry.json"],
    dimensions_count: [n(reg.counts.dimensions), "Governed dimensions", "registry.json"],
    products_count: [n(reg.counts.products), "Dashboard products", "registry.json"],
    visuals_count: [n(reg.counts.visuals), "Dashboard visuals", "registry.json"],
    dbt_tests_passed: [n(p.tests_passed), "dbt tests passed", "manifest.json"],
    dbt_tests_warned: [n(p.tests_warned), "dbt tests warned", "manifest.json"],
    dbt_tests_failed: [n(p.tests_failed), "dbt tests failed", "manifest.json"],
    models: [n(p.relations_by_type.model), "dbt models", "manifest.json"],
    seeds: [n(p.relations_by_type.seed), "dbt seeds", "manifest.json"],
    sources: [n(p.relations_by_type.source), "dbt sources", "manifest.json"],
    withheld_cells: [n(a.withheld_cells), "Withheld cells", "manifest.json (disclosure audit)"],
    patient_derived_cells: [n(a.patient_derived_cells), "Patient-derived cells", "manifest.json (disclosure audit)"],
    withheld_primary: [n(a.withheld_primary), "Withheld small cells", "manifest.json (disclosure audit)"],
    withheld_complementary: [n(a.withheld_complementary), "Complementary withheld cells", "manifest.json (disclosure audit)"],
    audit_rounds: [n(a.audit_rounds), "Disclosure audit rounds", "manifest.json (disclosure audit)"],
    tier_label: [man.data_tier.label, "Data tier", "manifest.json"],
    intents_count: [n(ask.intents.length), "Registered intents", "ask/registry.json"],
    targets: [
      reg.targets
        .map((t) => {
          const name = definitionName(reg, t.tat_definition);
          const seg = t.applicability && t.applicability !== "All eligible ED stays" ? ` (${t.applicability})` : "";
          return `${name}${seg}: ${t.threshold.toLocaleString("en-US")} min`;
        })
        .join("; "),
      "Illustrative targets",
      "registry.json",
    ],
    tat_definitions: [
      Object.values(reg.parameters.tat_definitions)
        .map((d) => lcFirst(d.display_name))
        .join("; "),
      "TAT definitions",
      "registry.json",
    ],
  };
  const hit = table[key];
  return hit ? { value: hit[0], label: hit[1], source: hit[2] } : null;
}

function resolveText(text: string, ctx: { data: ComposeData; evidence: EvidenceObject[]; metadata: MetaEvidence[]; queryIds: Set<string> }): string {
  return text.replace(PLACEHOLDER, (_all, kind: string, body: string) => {
    if (kind === "meta") {
      const m = metaValue(body, ctx.data);
      if (!m) return "–";
      if (!ctx.metadata.some((x) => x.label === m.label)) ctx.metadata.push({ label: m.label, value: m.value, source: m.source });
      return m.value;
    }
    const r = REF.exec(body);
    if (!r) return "–";
    const [, product, visual, series, metric, dim, value] = r;
    const b = ctx.data.bundles.get(`${product}/${visual}`);
    if (!b) return "–";
    const results = b.results.filter((x) => x.filter === null && (!series || x.series === series));
    const take = (e: EvidenceObject | undefined) => {
      if (e && !ctx.evidence.includes(e)) {
        ctx.evidence.push(e);
        ctx.queryIds.add(e.source_query_id);
      }
      return e;
    };
    if (kind === "list") {
      const parts: string[] = [];
      for (const res of results) {
        // A zero-valued unclassified row (e.g. "Eligible (no exclusion)" in an exclusion count) is not listed.
        const rows = res.evidence.filter(
          (e) =>
            e.metric === metric &&
            e.scope === "row" &&
            Object.keys(e.dimensions).length &&
            !(e.value === 0 && Object.values(e.dimension_values).some((v) => v === null)),
        );
        if (rows.length) for (const e of rows) parts.push(`${rowLabel(e.dimensions)} (${take(e)!.display})`);
        else {
          const e = take(headlineItem(res, metric));
          if (e) parts.push(`${definitionName(ctx.data.registry, res.definition ?? res.series)} (${e.display})`);
        }
      }
      return parts.join("; ") || "withheld";
    }
    const res = results[0];
    if (!res) return "withheld";
    const e = dim
      ? res.evidence.find((x) => x.metric === metric && x.scope === "row" && sameValue(x.dimension_values[dim], value))
      : headlineItem(res, metric);
    if (!take(e)) return "withheld";
    return kind === "n" ? fmtN(e!.sample_size) : e!.display;
  });
}

// ----------------------------------------------------------------------------- entry point
const PAGE_LABELS: Record<string, string> = {
  executive_overview: "Executive Overview",
  ed_flow: "ED Flow",
  lab_performance: "Laboratory Performance",
  workflow_bottlenecks: "Workflow Bottlenecks",
  data_quality: "Data Quality & Pipeline",
};

export function pageLabel(product: string): string {
  return PAGE_LABELS[product] ?? product;
}

function linkFilter(data: ComposeData, product: string, interp: Extract<Interpretation, { kind: "answer" }>): ActiveFilter | null {
  const dims = data.ask.page_filters?.[product] ?? [];
  const v = interp.filter ?? (interp.groupValues.length === 1 ? interp.groupValues[0] : null);
  return v && dims.includes(v.dimension) ? { dimension: v.dimension, value: v.code } : null;
}

function link(ref: VisualRef | "none" | null | undefined) {
  return ref && ref !== "none" ? ref : null;
}

let nextId = 1;

/** The next answer id (shared by every answer builder, so ids stay unique within a session). */
export function answerId(): number {
  return nextId++;
}

function suggestionsFor(data: ComposeData, keys?: string[]): { label: string; question: string }[] {
  const qs = keys?.length ? keys : data.ask.starters.slice(0, 3);
  return qs.map((q) => ({ label: q, question: q }));
}

export function compose(question: string, interp: Interpretation, data: ComposeData): Answer {
  const { ask, registry } = data;
  const base = {
    id: nextId++,
    question,
    groups: [] as AnswerGroup[],
    points: [] as string[],
    limitations: [] as string[],
    evidence: [] as EvidenceObject[],
    metadata: [] as MetaEvidence[],
    withheld: [] as string[],
    chart: null,
    visual: null,
    dashboard: null,
    options: [] as { label: string; question: string }[],
    sources: [] as string[],
    steps: [] as string[],
    log: [] as { label: string; value: string }[],
    causal: false,
    contextUsed: interp.contextUsed,
    corrected: interp.parsed.corrections,
    context: null,
  };
  const recognized = interp.parsed.recognized.map((r) => r.phrase);
  const commonLog = [
    ...(interp.parsed.corrections.length ? [{ label: "Corrected", value: interp.parsed.corrections.map((c) => `${c.from} → ${c.to}`).join(", ") }] : []),
    { label: "Recognised terms", value: recognized.length ? recognized.join(", ") : "none" },
  ];

  if (interp.kind === "decline") {
    if (interp.reason === "calendar") {
      const k = ask.intents.find((i) => i.key === ask.responses.calendar)!;
      const kd = knowledge(question, k, data, base, interp.contextUsed);
      return {
        ...kd,
        kind: "decline",
        reason: "calendar",
        steps: ["Recognised a calendar concept (weekday, month, year or a trend over dates).", "Declined: MIMIC dates are shifted (ADR-002); offered supported time dimensions instead."],
        log: [{ label: "Decision", value: "Declined: calendar analysis unavailable" }, ...commonLog],
      };
    }
    const text = (ask.responses[interp.reason] ?? ask.responses.out_of_scope).replace("{topic}", interp.topic ?? "that topic");
    return {
      ...base,
      kind: "decline",
      reason: interp.reason,
      headline: text,
      options: suggestionsFor(data),
      steps: [
        interp.reason === "out_of_scope" || interp.reason === "not_understood"
          ? "Found no registered intent for the question."
          : `Recognised a ${interp.reason.replace("_", "-")} request.`,
        "Declined without reading any data; suggested supported questions.",
      ],
      log: [{ label: "Decision", value: `Declined: ${interp.reason}` }, ...commonLog],
    };
  }
  if (interp.kind === "clarify") {
    return {
      ...base,
      kind: "clarify",
      headline: interp.relaxed ? "Which measure do you mean? Choose one:" : "That question could mean more than one thing. Did you mean:",
      options: interp.options.map((o) => ({ label: o.label, question: o.example })),
      steps: [`Found ${interp.options.length} registered intents that fit equally well.`, "Asked for clarification instead of guessing."],
      log: [{ label: "Decision", value: `Clarify between ${interp.options.map((o) => o.key).join(", ")}` }, ...commonLog],
    };
  }

  const intent = interp.intent;
  const classLabel = ask.classes[intent.class] ?? intent.class;
  if (intent.template === "knowledge") {
    const kd = knowledge(question, intent, data, base, interp.contextUsed);
    return { ...kd, log: [...kd.log, ...commonLog], context: null };
  }

  const metric = intent.statistics![interp.statistic];
  const ctx: Ctx = { data, interp, intent, metric, evidence: [], withheld: [], limitations: [], queryIds: new Set(), withheldCount: 0 };
  const part = TEMPLATES[intent.template](ctx);
  const limitations = [...(intent.limitations ?? [])];
  if (interp.unavailableStatistic === "mean") limitations.unshift(ask.responses.mean_note);
  else if (interp.unavailableStatistic) {
    limitations.unshift(`The ${interp.unavailableStatistic.toUpperCase()} is not published for this view; the ${subject(registry, metric, null)} is shown instead.`);
  }
  for (const u of interp.unsupported) {
    const label = data.ask.lexicon.concepts[u]?.label ?? u;
    limitations.unshift(`H-Analyze has no governed metric for ${label}.`);
  }
  if (interp.causal && !limitations.some((l) => /causation/i.test(l))) limitations.unshift(ask.responses.causal);
  if (ctx.evidence.some((e) => e.stability === "unstable_small_n")) limitations.push("Some figures are below the display minimum n: treat them as unstable.");

  const defCode = interp.definition ? (intent.definitions?.[interp.definition] ?? null) : null;
  const dimLabel = intent.dimension ? (registry.dimensions[intent.dimension]?.label ?? intent.dimension) : null;
  const filterLabel = interp.filter ? `${registry.dimensions[interp.filter.dimension]?.label ?? interp.filter.dimension} = ${interp.filter.code}` : null;
  const page = pageLabel(intent.source!.product);
  const steps = [
    `Interpreted the question as ${classLabel.toLowerCase()}: ${intent.label}.${interp.contextUsed ? " Used the previous question's context." : ""}`,
    `Selected the governed metric ${metric} (${metricName(registry, metric)})${defCode ? ` for the TAT definition ${defCode}` : ""}.`,
    ...(dimLabel ? [`${intent.via_slices ? "Compared the pre-computed slices" : "Grouped"} by ${dimLabel.toLowerCase()}.`] : []),
    ...(filterLabel ? [`Applied the page filter ${filterLabel} (a pre-computed, disclosure-protected slice).`] : []),
    `Read the published result${ctx.queryIds.size === 1 ? "" : "s"} ${[...ctx.queryIds].join(", ") || "(none)"} of the ${page} snapshot${ctx.withheldCount ? `; ${ctx.withheldCount} withheld cell${ctx.withheldCount === 1 ? " was" : "s were"} left out under the public disclosure policy` : ""}.`,
    `Phrased the answer from ${ctx.evidence.length} approved evidence object${ctx.evidence.length === 1 ? "" : "s"}; no SQL was generated and no number was computed.`,
  ];
  const chartRef = link(intent.visualization);
  const dashRef = link(intent.dashboard);
  const groupsLabel = part.groups.map((g) => g.label);
  return {
    ...base,
    kind: "answer",
    intentKey: intent.key,
    intentLabel: intent.label,
    classLabel,
    headline: part.headline,
    groups: part.groups,
    points: part.points,
    interpretation: intent.interpretation,
    limitations,
    evidence: ctx.evidence,
    withheld: ctx.withheld,
    chart: chartRef ? { ...chartRef, filter: linkFilter(data, chartRef.product, interp) } : null,
    visual: VISUALS[intent.template] ?? null,
    dashboard: dashRef ? { ...dashRef, filter: linkFilter(data, dashRef.product, interp) } : null,
    steps,
    log: [
      { label: "Intent", value: intent.key },
      { label: "Question class", value: classLabel },
      { label: "Metric", value: metric },
      ...(defCode ? [{ label: "TAT definition", value: defCode }] : []),
      ...(intent.dimension ? [{ label: "Dimension", value: intent.dimension }] : []),
      { label: "Filters", value: interp.filter ? `${interp.filter.dimension} = ${interp.filter.code}` : interp.groupValues.map((v) => `${v.dimension} = ${v.code}`).join(", ") || "none" },
      { label: "Query id", value: [...ctx.queryIds].join(", ") || "none" },
      { label: "Context", value: interp.contextUsed ? "follow-up: previous question's context used" : "new question" },
      ...commonLog,
    ],
    statistic: interp.statistic,
    definition: interp.definition,
    causal: interp.causal,
    context: contextFrom(interp, groupsLabel, ctx.withheld.length > 0),
  };
}

function knowledge(question: string, intent: Intent, data: ComposeData, base: Omit<Answer, "kind" | "headline">, contextUsed: boolean): Answer {
  const tctx = { data, evidence: [] as EvidenceObject[], metadata: [] as MetaEvidence[], queryIds: new Set<string>() };
  const headline = resolveText(intent.answer ?? "", tctx);
  const points = (intent.points ?? []).map((p) => resolveText(p, tctx));
  const classLabel = data.ask.classes[intent.class] ?? intent.class;
  const chartRef = link(intent.visualization);
  const dashRef = link(intent.dashboard);
  const nNumbers = tctx.evidence.length + tctx.metadata.length;
  return {
    ...base,
    question,
    kind: "answer",
    intentKey: intent.key,
    intentLabel: intent.label,
    classLabel,
    headline,
    points,
    interpretation: intent.interpretation,
    limitations: intent.limitation ? [intent.limitation] : [],
    evidence: tctx.evidence,
    metadata: tctx.metadata,
    chart: chartRef ? { ...chartRef, filter: null } : null,
    dashboard: dashRef ? { ...dashRef, filter: null } : null,
    options: (intent.suggestions ?? []).map((q) => ({ label: q, question: q })),
    sources: intent.sources ?? [],
    steps: [
      `Interpreted the question as ${classLabel.toLowerCase()}: ${intent.label}.${contextUsed ? " Used the previous question's context." : ""}`,
      "Answered from documented methodology and registry metadata (analytics/ask/knowledge.yml), not from patient rows.",
      nNumbers
        ? `Filled ${nNumbers} number${nNumbers === 1 ? "" : "s"} from approved evidence objects${tctx.metadata.length ? " and public snapshot metadata" : ""}; no number is written into the text.`
        : "The answer contains no numbers.",
    ],
    log: [
      { label: "Intent", value: intent.key },
      { label: "Question class", value: classLabel },
      { label: "Query id", value: [...tctx.queryIds].join(", ") || "none (documentation)" },
    ],
    causal: false,
    contextUsed,
    context: null,
  };
}
