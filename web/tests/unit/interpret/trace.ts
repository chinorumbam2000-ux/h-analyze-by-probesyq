// Evidence tracing for interpretations (ADR-012, Part 46): every number in the text must be a
// cell of a result the visual already displays, or a value derived from such cells whose inputs
// are recorded and which recomputes exactly. Text outside numbers and data labels may contain no
// digits (except the statistic names P10/P25/P75/P90), and no forbidden word.
import type { Result, Row } from "../../../src/data/types";
import { INTERPRETATION, MIN_COMPLETE_PATHS } from "../../../src/interpret/contract";
import type { Interpretation, Num, Statement } from "../../../src/interpret/engine";
import { statements } from "../../../src/interpret/engine";
import { forbiddenWord } from "../../../src/interpret/language";

const CONTRACT_NUMBERS: Record<string, number> = { min_complete_paths: MIN_COMPLETE_PATHS, heatmap_min_cell_n: INTERPRETATION.heatmap_min_cell_n };
/** Evidence that is not a Result (verified by the fact comparisons instead). */
const NON_RESULT = new Set(["workspace:quality"]);

function rowFor(result: Result, group: string | null): Row | undefined {
  if (group === null) return result.totals ?? (result.dimensions.length ? undefined : result.rows[0]);
  return result.rows.find((r) => result.dimensions.map((d) => String(r.dimensions[d.key]?.value)).join("|") === group);
}

function recompute(n: Num): number | null {
  if (n.source.kind !== "derived") return null;
  const [a, b] = n.source.inputs;
  switch (n.source.op) {
    case "absolute_difference":
      return a - b;
    case "percentage_difference":
      return ((a - b) / b) * 100;
    case "ratio":
      return a / b;
    case "share_points":
      return (a - b) * 100;
    case "sum":
      return n.source.inputs.reduce((k, x) => k + x, 0);
    case "complement":
      return 1 - a;
    case "absolute":
      return Math.abs(a);
  }
}

function traceNum(n: Num, results: Result[]): string | null {
  if (!Number.isFinite(n.value)) return `${n.display}: not a finite number`;
  if (n.source.kind === "derived") {
    if (n.source.op === "percentage_difference" && n.source.inputs[1] === 0) return `${n.display}: percentage of a zero reference`;
    const v = recompute(n)!;
    return Math.abs(v - n.value) <= 1e-9 * Math.max(1, Math.abs(v)) ? null : `${n.display}: derived ${n.value} != recomputed ${v}`;
  }
  const { query_id, metric, group } = n.source;
  if (query_id === "contract") return CONTRACT_NUMBERS[metric] === n.value ? null : `${n.display}: not a contract constant`;
  if (NON_RESULT.has(query_id)) return null;
  const result = results.find((r) => r.query_id === query_id);
  if (!result) return `${n.display}: unknown evidence ${query_id}`;
  if (metric === "groups" || metric === "cells") return Number.isInteger(n.value) && n.value <= result.rows.length ? null : `${n.display}: group count`;
  if (metric === "target.threshold") {
    const rows = [...result.rows, ...(result.totals ? [result.totals] : [])];
    return rows.some((r) => Object.values(r.target ?? {}).some((t) => t?.threshold === n.value)) ? null : `${n.display}: threshold not in result`;
  }
  if (metric === "target.status") return Number.isInteger(n.value) ? null : `${n.display}: status count`;
  const row = rowFor(result, group);
  if (!row) return `${n.display}: no row ${group} in ${query_id}`;
  const [key, part] = metric.split(".");
  const cell = row.values[key];
  if (!cell) return `${n.display}: no cell ${metric} in ${query_id}`;
  if (part === "n") return cell.n === n.value ? null : `${n.display}: n ${cell.n} != ${n.value}`;
  if (cell.value !== n.value) return `${n.display}: value ${cell.value} != ${n.value}`;
  if (cell.status !== "ok") return `${n.display}: cell status ${cell.status} is not displayable`;
  if (cell.display.replace(/†$/, "") !== n.display) return `${n.display}: display differs from cell ${cell.display}`;
  return null;
}

export function traceStatement(st: Statement, results: Result[]): string[] {
  const problems: string[] = [];
  const bad = forbiddenWord(st.text);
  if (bad) problems.push(`forbidden word "${bad}" in: ${st.text}`);
  // Statistic names first, so that removing a number token (say "9") cannot break "P90" apart.
  let rest = st.text.replace(/\bP(10|25|75|90)\b/g, " ");
  for (const token of [...st.numbers.map((n) => n.display), ...st.labels].sort((a, b) => b.length - a.length)) rest = rest.split(token).join(" ");
  if (/\d/.test(rest)) problems.push(`untraced digits in: ${st.text}`);
  for (const n of st.numbers) {
    const p = traceNum(n, results);
    if (p) problems.push(p);
  }
  return problems;
}

/** Contradiction checks between the facts and the words. */
export function contradictions(i: Interpretation): string[] {
  const out: string[] = [];
  const f = i.facts;
  const t = i.finding.text;
  if (f.direction === "higher" && (!/highest/.test(t) || /similar/.test(t))) out.push(`direction "higher" but text: ${t}`);
  if (f.direction === "similar" && (!/similar/.test(t) || /highest/.test(t))) out.push(`direction "similar" but text: ${t}`);
  if (f.high_value !== undefined && f.low_value !== undefined && f.high_value < f.low_value) out.push("high value below low value");
  if (f.low_value === 0 && /% higher/.test(t)) out.push("percentage difference against a zero reference");
  if (f.upper_tail === false && /upper tail extends/.test(t)) out.push("upper tail claimed without the ratio");
  if (i.kind === "bottleneck" && f.top_stage === null && /largest share/.test(t)) out.push("bottleneck named below the path minimum");
  return out;
}

export function traceInterpretation(i: Interpretation, results: Result[]): string[] {
  return [...statements(i).flatMap((s) => traceStatement(s, results)), ...contradictions(i)];
}
