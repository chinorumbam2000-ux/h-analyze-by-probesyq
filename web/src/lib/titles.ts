// Board-facing card titles. Presentation copy only: the governed visual title, question, metric
// and result are unchanged in the snapshot (and still used by Ask H-Analyze and the evidence
// panel). A visual without an entry here shows its governed title.
import type { Visual } from "../data/types";
import type { DecisionCategory } from "../interpret/engine";

export const DISPLAY_TITLE: Record<string, string> = {
  // headline figures
  kpi_ed_visits: "ED visits",
  kpi_ed_los: "Median ED length of stay",
  kpi_lab_volume: "Laboratory specimens",
  kpi_lab_first: "Median laboratory turnaround",
  kpi_lab_exclusions: "Laboratory exclusions",
  // ED
  ed_los_by_acuity: "ED length of stay by acuity",
  ed_los_by_arrival_mode: "ED length of stay by arrival mode",
  ed_los_by_disposition: "ED length of stay by disposition",
  ed_los_histogram: "Distribution of ED length of stay",
  ed_los_box_by_acuity: "Spread of ED length of stay by acuity",
  ed_milestones: "Time to key ED milestones",
  ed_los_target_status: "ED stays against the illustrative target",
  ed_target_status: "ED stays against the illustrative target",
  ed_arrivals_by_shift: "ED arrivals and admissions by shift",
  ed_coverage: "ED milestone data coverage",
  ed_stage_split: "Where admitted-patient ED time accumulates",
  // laboratory
  lab_first_by_priority: "Laboratory turnaround time by priority",
  lab_first_last_by_priority: "First and last laboratory result by priority",
  lab_result_spread: "Time from first to last laboratory result",
  lab_target_status: "Laboratory results against the illustrative target",
  lab_target_status_by_priority: "Laboratory target status by priority",
  lab_by_care_unit: "Laboratory turnaround time by care unit",
  lab_first_by_care_unit: "Slowest care units for laboratory turnaround",
  lab_care_unit_scatter: "Volume and turnaround time by care unit",
  lab_tests_ranked: "Tests with the longest laboratory turnaround",
  lab_priority_hour_heatmap: "Laboratory turnaround time by priority and collection hour",
  lab_first_histogram: "Distribution of laboratory turnaround time",
  lab_first_box_by_priority: "Spread of laboratory turnaround time by priority",
  lab_by_category: "Laboratory turnaround time by test category",
  lab_by_shift: "Laboratory turnaround time by shift",
  lab_collections_by_hour: "Specimen collections by hour of day",
  lab_detail_table: "Laboratory turnaround by priority and category",
  lab_exclusions: "Laboratory exclusions by reason",
  // workflow
  ed_stage_mean: "Where admitted-patient ED time accumulates",
  ed_stage_total: "Where admitted-patient ED time accumulates",
  lab_stage_mean: "Where laboratory turnaround time accumulates",
  lab_stage_total: "Where laboratory turnaround time accumulates",
  ed_stage_by_acuity: "ED stage time by acuity",
  lab_stage_by_priority: "Laboratory stage time by priority",
  // data quality
  funnel_ed_los: "ED length of stay: source-to-metric funnel",
  funnel_lab_first: "Laboratory turnaround: source-to-metric funnel",
};

export function displayTitle(visual: Pick<Visual, "key" | "title">): string {
  return DISPLAY_TITLE[visual.key] ?? visual.title;
}

/** Short action label for a decision consideration (docs/interpretation.md decision categories). */
export const DECISION_LABEL: Record<DecisionCategory, string> = {
  investigate: "Investigate",
  compare: "Compare",
  monitor: "Monitor",
  validate: "Validate",
  review_workflow: "Review",
  review_resource_process_data: "Review",
};
