// Executive Summary (ADR-012, docs/interpretation.md): three to five findings chosen by fixed,
// documented rules, in a fixed order — never by which result looks most striking:
//   1. primary       the headline median of the selected measure (n >= the median display minimum)
//   2. group_difference  the mapped dimension with the largest relative difference between its
//                    highest and lowest rank-eligible groups, if that difference is >= 10%
//                    (ties: the first dimension in mapping order)
//   3. bottleneck    the stage with the largest share of measured time (>= 20 complete paths)
//   4. target        the share within the user-provided target (when a target was entered)
//   5. quality       the most common data-quality issue, when >= 5% of source rows are excluded
//                    or >= 5% are flagged
//   6. distribution  an upper-tail statement, when P90 >= 2 x the median (n >= 30)
// The first five that meet their rule are shown. The Python reference
// (tests/reference_analytics/workspace_model.py: executive_selection) implements the same rules
// independently, and the randomized differential suite compares the two on every dataset.
import type { Cell, Result } from "../data/types";
import type { Filter } from "../workspace/analytics";
import type { WorkspaceAnalytics } from "../workspace/analytics";
import { fmtMinutes, fmtShare } from "../workspace/format";
import type { ReasonCount, WorkspaceModel } from "../workspace/model";
import { WORKFLOWS } from "../workspace/semantics";
import { INTERPRETATION, MIN_COMPLETE_PATHS, MIN_N } from "./contract";
import type { DecisionCategory, Num, Statement } from "./engine";
import { L, cellNum, countNum, derived, rankGroups, say } from "./engine";
import { qualityLabel } from "./language";
import type { Reliability } from "./reliability";
import { workspaceReliability } from "./reliability";

export type FindingKind = "primary" | "group_difference" | "bottleneck" | "target" | "quality" | "distribution";

export interface Finding {
  kind: FindingKind;
  heading: string;
  statement: Statement;
  consideration: Statement;
  decision_category: DecisionCategory;
  facts: Record<string, string | number | null>;
  evidence_query_ids: string[];
}

export interface ExecutiveSummary {
  measure: string;
  metric: string;
  filter: { dimension: string; label: string; value: string } | null;
  scope: Statement;
  findings: Finding[];
  /** Set when fewer than the minimum number of findings meet their evidence rules. */
  shortfall: string | null;
  reliability: Reliability;
  limitations: string[];
  rules: string;
  /** Every result the findings read (stage shares come from the stage contribution). */
  evidence: Result[];
  /** First and last start date: only when the user confirmed the dates are real calendar dates. */
  period: { from: string; to: string } | null;
}

export const SELECTION_RULES =
  "Findings are selected by fixed rules in a fixed order (headline, largest group difference of at least 10%, largest stage share with at least 20 complete paths, user-provided target, material data-quality issue, upper tail), not by how striking a result is.";

const ok = (c: Cell | undefined): c is Cell => !!c && c.value !== null && c.status === "ok";

/** Reasons in the contract order: rows (desc), code, metric. */
export function orderedReasons(reasons: ReasonCount[]): ReasonCount[] {
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...reasons].sort((a, b) => b.rows - a.rows || cmp(a.code, b.code) || cmp(a.metric ?? "", b.metric ?? ""));
}

export async function executiveSummary(a: WorkspaceAnalytics, metricKey: string, filter: Filter | null): Promise<ExecutiveSummary> {
  const model: WorkspaceModel = a.model;
  const metric = a.metric(metricKey);
  const wf = WORKFLOWS[metric.workflow];
  const units = wf.unitPlural;
  const totals = await a.query(metric.key, null, filter, { stats: ["tat_median_minutes", "tat_p90_minutes", "workflow_count"] });
  const row = totals.rows[0];
  const qid = totals.query_id;
  const meta = (k: string) => totals.metrics.find((m) => m.key === k);
  const n = row.values.workflow_count.value ?? 0;
  const med = row.values.tat_median_minutes;
  const p90 = row.values.tat_p90_minutes;
  const nNum = countNum(n, qid, "workflow_count", null);
  const measure = metric.label;
  const findings: Finding[] = [];
  const evidence: Result[] = [totals];

  // 1. headline
  if (n >= MIN_N.median && ok(med)) {
    const m = cellNum(med, meta("tat_median_minutes"), qid, null);
    findings.push({
      kind: "primary",
      heading: "Headline",
      statement: ok(p90)
        ? say`The median ${L(measure)} is ${m} across ${nNum} eligible ${L(units)}; one in ten took longer than ${cellNum(p90, meta("tat_p90_minutes"), qid, null)} (P90).`
        : say`The median ${L(measure)} is ${m} across ${nNum} eligible ${L(units)}.`,
      consideration: say`Monitor the median and P90 of ${L(measure)} as new extracts are analysed.`,
      decision_category: "monitor",
      facts: { median: med.value, n },
      evidence_query_ids: [qid],
    });
  }

  // 2. largest group difference
  let best: { dim: string; label: string; result: Result; rel: number; hi: ReturnType<typeof rankGroups>["groups"][0]; lo: ReturnType<typeof rankGroups>["groups"][0] } | null = null;
  for (const d of model.dimensions.filter((x) => !x.derived && metric.allowedDimensions.includes(x.key))) {
    if (filter && filter.dimension === d.key) continue;
    const r = await a.query(metric.key, d.key, filter, { stats: ["tat_median_minutes", "workflow_count"] });
    if (r.rows.length < 2) continue;
    const { groups } = rankGroups(r.rows, d.key, "tat_median_minutes");
    if (groups.length < 2) continue;
    const hi = groups[0];
    const lo = groups[groups.length - 1];
    if (lo.value === 0) continue;
    const rel = (hi.value - lo.value) / lo.value;
    if (rel < INTERPRETATION.meaningful_relative_difference_from) continue;
    if (!best || rel > best.rel) best = { dim: d.key, label: d.label, result: r, rel, hi, lo };
  }
  if (best) {
    const { hi, lo, result } = best;
    evidence.push(result);
    const sm = result.metrics.find((m) => m.key === "tat_median_minutes");
    const v = (g: typeof hi) => cellNum(g.row.values.tat_median_minutes, sm, result.query_id, g.key);
    const gn = (g: typeof hi) => countNum(g.n, result.query_id, "tat_median_minutes.n", g.key);
    findings.push({
      kind: "group_difference",
      heading: `Largest difference by ${best.label.toLowerCase()}`,
      statement: say`${L(hi.label)} has the highest median ${L(measure)}, ${v(hi)} (n = ${gn(hi)}), compared with ${v(lo)} for ${L(lo.label)} (n = ${gn(lo)}): a difference of ${derived("absolute_difference", [hi.value, lo.value], "minutes")} (${derived("percentage_difference", [hi.value, lo.value], "percent")} higher).`,
      consideration: say`Investigate the workflow differences between ${L(hi.label)} and ${L(lo.label)}, and check whether case mix or record completeness accounts for the gap.`,
      decision_category: "investigate",
      facts: { dimension: best.dim, high: hi.key, low: lo.key, high_value: hi.value, low_value: lo.value },
      evidence_query_ids: [result.query_id],
    });
  }

  // 3. bottleneck
  const st = await a.stages(filter);
  if (st && st.stages.length >= 2 && st.completePaths >= MIN_COMPLETE_PATHS) {
    const ranked = [...st.stages].sort((x, y) => y.share - x.share);
    const top = ranked[0];
    const next = ranked[1];
    const sid = `workspace:stages:${metric.key}${filter ? `:${filter.dimension}=${filter.value}` : ""}`;
    const share = (s: typeof top): Num => ({ value: s.share, display: fmtShare(s.share), unit: "share", source: { kind: "cell", query_id: sid, metric: "stage_share_of_path_time", group: s.metric } });
    findings.push({
      kind: "bottleneck",
      heading: "Where workflow time accumulates",
      statement: say`${L(top.label)} accounts for the largest share of measured workflow time: ${share(top)} across ${countNum(st.completePaths, sid, "complete_path_volume", st.stages[0].metric)} complete paths, compared with ${share(next)} for ${L(next.label)}.`,
      consideration: say`Review resource, staffing and process data for ${L(top.label)}; the share shows where time is spent, not why.`,
      decision_category: "review_resource_process_data",
      facts: { stage: top.metric, share: top.share },
      evidence_query_ids: [sid],
    });
  }

  // 4. target
  const within = row.values.within_target_share;
  if (metric.target !== null && within && within.value !== null && n >= MIN_N.within_target_share) {
    const threshold: Num = { value: metric.target, display: fmtMinutes(metric.target), unit: "minutes", source: { kind: "cell", query_id: qid, metric: "target.threshold", group: null } };
    const w = cellNum(within, meta("within_target_share"), qid, null);
    findings.push({
      kind: "target",
      heading: "User-provided target",
      statement: say`${w} of eligible ${L(units)} finished within the user-provided target of ${threshold}; ${derived("complement", [within.value], "share")} did not.`,
      consideration:
        within.value >= 1
          ? say`Monitor: every eligible record finished within the user-provided target.`
          : say`Review the workflow of the ${L(units)} outside the user-provided target, starting with the groups that have the most of them.`,
      decision_category: within.value >= 1 ? "monitor" : "review_workflow",
      facts: { within: within.value, threshold: metric.target },
      evidence_query_ids: [qid],
    });
  }

  // 5. material data-quality issue (whole file)
  const q = model.quality;
  const src = q.sourceRows || 1;
  if (q.excluded / src >= INTERPRETATION.material_quality.exclusion_rate_from || q.flagged / src >= INTERPRETATION.material_quality.flagged_rate_from) {
    const top = orderedReasons(q.reasons).find((r) => r.action !== "not_applicable");
    if (top) {
      const qq = "workspace:quality";
      const share = (v: number): Num => ({ value: v / src, display: fmtShare(v / src), unit: "share", source: { kind: "derived", op: "ratio", inputs: [v, src] } });
      findings.push({
        kind: "quality",
        heading: "Data quality",
        statement: say`${share(q.excluded)} of source rows were excluded from ${L(model.primary.label)} and ${share(q.flagged)} were flagged for review. The most common issue is “${L(qualityLabel(top.code, model))}” (${countNum(top.rows, qq, top.code, null)} rows).`,
        consideration: say`Validate the source extract with its data owner, starting with “${L(qualityLabel(top.code, model))}”.`,
        decision_category: "validate",
        facts: { code: top.code, rows: top.rows },
        evidence_query_ids: [qq],
      });
    }
  }

  // 6. upper tail
  if (n >= MIN_N.p90 && ok(med) && ok(p90) && med.value! > 0 && p90.value! / med.value! >= INTERPRETATION.upper_tail_ratio_from) {
    findings.push({
      kind: "distribution",
      heading: "Long upper tail",
      statement: say`The upper tail extends substantially beyond the median: P90 is ${cellNum(p90, meta("tat_p90_minutes"), qid, null)} compared with a median of ${cellNum(med, meta("tat_median_minutes"), qid, null)}.`,
      consideration: say`Investigate the longest ${L(units)} (above the P90) to see whether they share a step, category or time of day.`,
      decision_category: "investigate",
      facts: { median: med.value, p90: p90.value },
      evidence_query_ids: [qid],
    });
  }

  const shown = findings.slice(0, INTERPRETATION.executive_summary.max_findings);
  const f = totals.filters_applied[0];
  const reliability = workspaceReliability(model, units);
  const limitations = [
    "Describes the uploaded file only; it is not a benchmark or a hospital-wide result.",
    "Differences between groups are associations, not evidence of cause.",
    ...(metric.target !== null ? ["The target was entered by you for this analysis; it is not a clinical or regulatory standard."] : []),
    ...(model.calendar ? [] : ["Calendar trends are not shown: the dates were not confirmed as real operational dates."]),
  ];
  return {
    measure,
    metric: metric.key,
    filter: f ? { dimension: f.dimension, label: f.label, value: f.values[0].label } : null,
    scope: f
      ? say`${L(measure)} for ${nNum} eligible ${L(units)} with ${L(f.label)} = ${L(f.values[0].label)}.`
      : say`${L(measure)} for ${nNum} eligible ${L(units)} from ${countNum(q.sourceRows, "workspace:quality", "source_rows", null)} source rows.`,
    findings: shown,
    shortfall:
      shown.length < INTERPRETATION.executive_summary.min_findings
        ? `Only ${shown.length} finding${shown.length === 1 ? "" : "s"} met the evidence rules for this selection; no further findings are added.`
        : null,
    reliability,
    limitations,
    rules: SELECTION_RULES,
    evidence,
    period: await a.period(metric.key, filter),
  };
}
