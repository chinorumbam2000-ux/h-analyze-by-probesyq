// Hand-written miniature of the snapshot format (not real data).
import type { Cell, Registry, Result, Visual } from "../../src/data/types";

export const ok = (value: number, display: string, n = value): Cell => ({ value, n, status: "ok", display });
export const withheld = (): Cell => ({ value: null, n: null, status: "suppressed", display: "Suppressed" });

export const registry = {
  counts: { metrics: 3, dimensions: 2, products: 1, visuals: 2 },
  metrics: {},
  dimensions: {},
  parameters: { tat_definitions: {}, pathways: {} },
  targets: [],
  data_tiers: {},
  disclosure: { public_min_cell_size: 11, suppressed_display: "Suppressed", suppressed_status: "suppressed", notes: ["Small cells are withheld."] },
  calendar_rule: "No calendar trends.",
  design_tokens: {
    status: {
      within_target: { light: "#0aac23", dark: "#0aac23", icon: "check", text: "Within target" },
      approaching_target: { light: "#fbb315", dark: "#fbb315", icon: "triangle", text: "Approaching target" },
      outside_target: { light: "#dc3c3d", dark: "#dc3c3d", icon: "cross", text: "Outside target" },
      excluded: { light: "#c2c2c2", dark: "#474747", icon: "dash", text: "Excluded" },
      no_target: { light: "#e7e7e7", dark: "#303030", icon: "none", text: "No target" },
    },
    categorical: [{ light: "#257de0", dark: "#338ced" }, { light: "#f47230", dark: "#e76624" }],
    sequential_blue: ["#cce3fd", "#338ced", "#0e3d7e"],
    neutral: { text: { light: "#191919", dark: "#efefef" }, secondary: { light: "#666666", dark: "#9c9c9c" }, gridline: { light: "#e7e7e7", dark: "#303030" }, axis: { light: "#c2c2c2", dark: "#474747" } },
  },
  interpretation: { metric_types: { distribution: "Describes eligible workflows in this sample." }, allowed: [], not_allowed: [] },
} as unknown as Registry;

const median = { key: "tat_median_minutes", display_name: "Median TAT", type: "distribution", unit: "minutes", description: "", aggregation: "quantile", quantile: 0.5, min_n_display: 10, disclosure: "patient_derived", target_comparable: true };
const volume = { key: "tat_eligible_volume", display_name: "Eligible volume", type: "count", unit: "workflows", description: "", aggregation: "count", quantile: null, min_n_display: 0, disclosure: "patient_derived", target_comparable: false };

export function acuityResult(): Result {
  const t = (status: string, label: string) => ({ tat_median_minutes: { target_code: "DEMO_ED_LOS", threshold: 360, status, status_label: label } });
  return {
    query_id: "q_test",
    request: { metrics: ["tat_median_minutes", "tat_eligible_volume"], dimensions: ["acuity"], tat_definition: "ED_ARRIVAL_TO_DEPARTURE", compare_to_target: true },
    metrics: [median, volume],
    definition: { kind: "tat_definition", code: "ED_ARRIVAL_TO_DEPARTURE", display_name: "ED length of stay", known_limitation: "Shifted dates." },
    dimensions: [{ key: "acuity", label: "Triage acuity (ESI)" }],
    filters_applied: [],
    rows: [
      { dimensions: { acuity: { value: "ESI_2", label: "ESI 2" } }, values: { tat_median_minutes: ok(358, "358.0 min", 97), tat_eligible_volume: ok(97, "97") }, target: t("within_target", "Within target") },
      { dimensions: { acuity: { value: "ESI_3", label: "ESI 3" } }, values: { tat_median_minutes: ok(400.2, "400.2 min", 90), tat_eligible_volume: ok(90, "90") }, target: t("outside_target", "Outside target") },
      { dimensions: { acuity: { value: "ESI_4", label: "ESI 4" } }, values: { tat_median_minutes: withheld(), tat_eligible_volume: withheld() } },
      { dimensions: { acuity: { value: "NOT_RECORDED", label: "Not recorded" } }, values: { tat_median_minutes: withheld(), tat_eligible_volume: withheld() } },
    ],
    totals: null,
    truncated: false,
  };
}

export function acuityVisual(extra: Partial<Visual> = {}): Visual {
  return {
    key: "ed_los_by_acuity",
    title: "ED LOS by acuity",
    visual: "column",
    question: "Do higher-acuity patients stay longer?",
    why: "Ordinal categories.",
    note: null,
    result: acuityResult(),
    filter_modes: { acuity: { mode: "highlight", reason: null }, shift: { mode: "fixed", reason: "Too few stays." } },
    ...extra,
  };
}
