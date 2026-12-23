// Interpretation and reliability constants of the statistical contract
// (analytics/assurance/statistical-contract.yml, ADR-012). A unit test compares every value here
// with the YAML (through the generated assurance vectors), so the two cannot drift.

export const CONTRACT_VERSION = "1.0.0";

export const MIN_N = { median: 10, mean: 10, p25: 10, p75: 10, within_target_share: 10, p10: 30, p90: 30 } as const;
export const MIN_COMPLETE_PATHS = 20;

export const RELIABILITY_RULES = {
  eligible_n: { moderate_below: 100, limited_below: 30 },
  exclusion_rate: { moderate_from: 0.1, limited_from: 0.3 },
  missing_timestamp_rate: { moderate_from: 0.1, limited_from: 0.3 },
  duplicate_rate: { moderate_from: 0.02, limited_from: 0.1 },
  chronology_invalid_rate: { moderate_from: 0.02, limited_from: 0.1 },
  unresolved_mapping: { limited_from: 1 },
} as const;
export const GROUP_RELIABILITY = { limited_below: 10, moderate_below: 30 } as const;

export const INTERPRETATION = {
  similar_relative_difference_below: 0.05,
  meaningful_relative_difference_from: 0.1,
  upper_tail_ratio_from: 2.0,
  heatmap_min_cell_n: 10,
  executive_summary: { min_findings: 3, max_findings: 5 },
  material_quality: { exclusion_rate_from: 0.05, flagged_rate_from: 0.05 },
} as const;

/** Groups that are never ranked, compared or named; they are only counted. */
export const UNSPECIFIED_GROUPS = ["__none__", "UNATTRIBUTED", "UNKNOWN", "Not recorded"];

/** Words an interpretation never uses (contract: interpretation.forbidden_words). */
export const FORBIDDEN_WORDS = [
  "significant",
  "significantly",
  "causes",
  "caused",
  "because",
  "due to",
  "probably",
  "maybe",
  "seems like",
  "AI thinks",
  "cool insight",
  "interesting result",
  "bad performance",
  "certified",
  "clinically validated",
  "100% accurate",
  "guaranteed",
];

/**
 * Metrics whose calculation is covered by the cross-engine assurance suite (golden files,
 * reference implementation, randomized differential tests). Only these carry the
 * "Calculation verified" indicator.
 */
export const VERIFIED_METRICS = new Set([
  // published governed engine (tests/test_assurance_published.py)
  "tat_population_volume",
  "tat_eligible_volume",
  "tat_excluded_volume",
  "tat_exclusion_rate",
  "tat_median_minutes",
  "tat_p10_minutes",
  "tat_p25_minutes",
  "tat_p75_minutes",
  "tat_p90_minutes",
  "tat_mean_minutes",
  "tat_total_minutes",
  "tat_within_target_rate",
  "stage_mean_minutes",
  "stage_total_minutes",
  "stage_share_of_path_time",
  "complete_path_volume",
  // workspace (web/tests/unit/workspace/assurance.*.test.ts)
  "workflow_count",
  "tat_min_minutes",
  "tat_max_minutes",
  "within_target_share",
  "stage_median_minutes",
]);
