// Interpretation contexts: what a visual's interpretation may read besides its own result — the
// headline row of the same measure under the same filter (the KPI row already on the page) and
// the data reliability of the dataset. Nothing here queries data.
import type { ProductPage, Result, Visual } from "../data/types";
import type { WorkspaceDashboard } from "../workspace/dashboard";
import type { WorkspaceModel } from "../workspace/model";
import { WORKFLOWS } from "../workspace/semantics";
import type { InterpretContext } from "./engine";
import { publishedReliability, workspaceReliability } from "./reliability";

export function workspaceContext(dash: WorkspaceDashboard, model: WorkspaceModel): InterpretContext {
  const units = WORKFLOWS[dash.metric.workflow].unitPlural;
  return {
    tier: "workspace",
    targetName: "user-provided target",
    unitPlural: units,
    reliability: workspaceReliability(model, units),
    totals: { row: dash.totals.rows[0], queryId: dash.totals.query_id, metrics: dash.totals.metrics },
    calendarConfirmed: model.calendar,
  };
}

const UNIT_BY_DEFINITION: [RegExp, string][] = [
  [/lab|specimen|result/i, "tests"],
  [/ed|emergency|arrival|departure|length of stay/i, "encounters"],
];

function unitsFor(result: Result | undefined): string {
  const name = `${result?.definition?.code ?? ""} ${result?.definition?.display_name ?? ""}`;
  return UNIT_BY_DEFINITION.find(([re]) => re.test(name))?.[1] ?? "workflows";
}

/** The headline (KPI) result of the same definition on a published page, if the page has one. */
function headline(page: ProductPage, visual: Visual): Result | undefined {
  const def = visual.result?.request.tat_definition ?? visual.series?.[0]?.result.request.tat_definition;
  const kpis = page.visuals.filter((v) => v.visual === "kpi" && v.result && !(v.result.request.dimensions ?? []).length);
  const same = kpis.filter((v) => v.result!.request.tat_definition === def);
  const pick = (list: Visual[]) => list.find((v) => v.result!.request.metrics.includes("tat_p90_minutes") || v.result!.request.metrics.includes("tat_median_minutes"));
  return (pick(same) ?? (def ? undefined : pick(kpis)))?.result;
}

export function publishedContext(page: ProductPage, visual: Visual): InterpretContext {
  const result = visual.result ?? visual.series?.[0]?.result;
  const head = headline(page, visual);
  const row = head ? (head.totals ?? head.rows[0]) : undefined;
  const units = unitsFor(result);
  return {
    tier: "public",
    targetName: "illustrative target",
    unitPlural: units,
    reliability: publishedReliability(result, units) ?? publishedReliability(head, units),
    totals: head && row ? { row, queryId: head.query_id, metrics: head.metrics } : null,
    calendarConfirmed: false,
  };
}
