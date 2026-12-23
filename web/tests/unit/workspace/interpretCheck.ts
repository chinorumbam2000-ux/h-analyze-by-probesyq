// Interpretation checks of the randomized differential suite (ADR-012, Part 50): on every seeded
// dataset, the interpretation layer's facts (direction, highest/lowest group, values, upper tail,
// largest stage, executive findings) and the data reliability level and inputs must equal the
// independent Python reference, and every number in every narrative must trace to a result.
import type { Result } from "../../../src/data/types";
import * as C from "../../../src/interpret/contract";
import { workspaceContext } from "../../../src/interpret/context";
import { interpretVisual } from "../../../src/interpret/engine";
import { workspaceReliability } from "../../../src/interpret/reliability";
import { executiveSummary } from "../../../src/interpret/summary";
import type { WorkspaceAnalytics } from "../../../src/workspace/analytics";
import { buildDashboard } from "../../../src/workspace/dashboard";
import type { WorkspaceModel } from "../../../src/workspace/model";
import { traceInterpretation, traceStatement } from "../interpret/trace";
import type { Recorder, VectorCase, VectorFile } from "./assurance";

export async function checkInterpretation(c: VectorCase, model: WorkspaceModel, a: WorkspaceAnalytics, r: Recorder) {
  const e = c.expected;
  const id = c.id;
  const p = model.primary.key;

  // ---- data reliability
  const rel = workspaceReliability(model, "records");
  r.same(`${id} reliability level`, rel.level, e.reliability.level);
  for (const [k, v] of Object.entries(e.reliability.inputs)) r.num(k === "eligible_n" || k === "unresolved_mapping" ? "count" : "rate", `${id} reliability ${k}`, rel.inputs[k as keyof typeof rel.inputs], v);

  // ---- the dashboard's own visuals, interpreted with the page context
  const dash = await buildDashboard(a, p, null);
  const ctx = workspaceContext(dash, model);
  const visuals = dash.sections.flatMap((s) => s.cards.flatMap((card) => card.views.map((v) => v.visual)));
  const find = (key: string) => visuals.find((v) => v.key === key);

  for (const [dim, want] of Object.entries(e.interpretation.comparisons)) {
    const v = find(`by_${dim}`);
    const i = v ? interpretVisual(v, ctx) : null;
    const label = `${id} comparison by ${dim}`;
    if (!want) {
      r.same(`${label} (no comparison)`, i === null || i.facts.direction === "single" || i.facts.direction === "none", true);
      continue;
    }
    if (!i) {
      r.same(label, "no interpretation", "comparison");
      continue;
    }
    if (v!.result!.truncated) continue; // the chart keeps the 15 largest groups; the reference ranks all
    r.same(`${label} direction`, i.facts.direction, want.direction);
    r.same(`${label} highest`, i.facts.high, want.high);
    r.same(`${label} lowest`, i.facts.low, want.low);
    r.same(`${label} second`, i.facts.second, want.second);
    r.same(`${label} eligible groups`, i.facts.eligible_groups, want.eligible_groups);
    r.num("quantile", `${label} high value`, i.facts.high_value, want.high_value);
    r.num("quantile", `${label} low value`, i.facts.low_value, want.low_value);
    r.num("quantile", `${label} difference`, i.facts.absolute_difference, want.absolute_difference);
    r.num("rate", `${label} percentage`, i.facts.percentage_difference, want.percentage_difference);
  }

  const dist = find("distribution");
  const di = dist ? interpretVisual(dist, ctx) : null;
  r.same(`${id} upper tail`, di?.facts.upper_tail ?? false, e.interpretation.distribution.upper_tail);

  const sv = find("stages");
  const si = sv ? interpretVisual(sv, ctx) : null;
  const wb = e.interpretation.bottleneck;
  r.same(`${id} largest stage`, si?.facts.top_stage ?? null, wb?.stage ?? null);
  if (wb && si) {
    r.num("stage", `${id} largest stage share`, si.facts.top_share, wb.share);
    r.same(`${id} next stage`, si.facts.next_stage, wb.next);
    r.num("count", `${id} complete paths`, si.facts.paths, wb.paths);
  }

  // ---- every interpretation traces to its evidence and has no contradictions
  for (const v of visuals) {
    const i = interpretVisual(v, ctx);
    if (!i) continue;
    r.same(`${id} ${v.key} evidence`, traceInterpretation(i, [v.result!, dash.totals]), []);
  }

  // ---- executive summary selection
  const ex = await executiveSummary(a, p, null);
  r.same(
    `${id} executive kinds`,
    ex.findings.map((f) => f.kind),
    e.interpretation.executive.map((f) => f.kind),
  );
  ex.findings.forEach((f, k) => {
    const want = e.interpretation.executive[k];
    if (!want || want.kind !== f.kind) return;
    for (const [key, w] of Object.entries(want)) {
      if (key === "kind" || key === "metric") continue;
      if (typeof w === "number") r.num(key === "n" || key === "rows" ? "count" : "quantile", `${id} executive ${f.kind}.${key}`, f.facts[key] as number, w);
      else r.same(`${id} executive ${f.kind}.${key}`, f.facts[key], w);
    }
  });
  const evidence: Result[] = [...ex.evidence, ...(sv ? [sv.result!] : [])];
  r.same(
    `${id} executive evidence`,
    [ex.scope, ...ex.findings.flatMap((f) => [f.statement, f.consideration])].flatMap((s) => traceStatement(s, evidence)),
    [],
  );
}

/** The TypeScript contract constants equal the YAML contract (through the generated vectors). */
export function checkContract(contract: VectorFile["contract"], r: Recorder) {
  const y = contract as unknown as Record<string, Record<string, unknown>>;
  r.same("contract version", C.CONTRACT_VERSION, y.contract_version);
  r.same("min n", C.MIN_N, (y.display_rules as { min_n_display: unknown }).min_n_display);
  r.same("complete paths", C.MIN_COMPLETE_PATHS, (y.complete_path as { min_complete_paths_for_bottleneck: number }).min_complete_paths_for_bottleneck);
  const rel = y.reliability as { rules: Record<string, unknown>; group: unknown };
  r.same("reliability rules", sortKeys(C.RELIABILITY_RULES), sortKeys(rel.rules));
  r.same("group reliability", sortKeys(C.GROUP_RELIABILITY), sortKeys(rel.group));
  const it = y.interpretation as Record<string, unknown>;
  const { forbidden_words, unspecified_groups, ...rules } = it;
  r.same("interpretation rules", sortKeys(C.INTERPRETATION), sortKeys(rules));
  r.same("forbidden words", C.FORBIDDEN_WORDS, forbidden_words);
  r.same("unspecified groups", C.UNSPECIFIED_GROUPS, unspecified_groups);
}

function sortKeys(o: unknown): unknown {
  if (Array.isArray(o) || typeof o !== "object" || o === null) return o;
  return Object.fromEntries(
    Object.keys(o)
      .sort()
      .map((k) => [k, sortKeys((o as Record<string, unknown>)[k])]),
  );
}
