// Shapes of the governed public snapshot (h-analyze export-dashboard, format v2).
// Every number shown by the dashboard comes from these documents: the frontend never
// computes a metric, a percentile, a share or a target status (ADR-009).

export type CellStatus =
  | "ok"
  | "below_display_min_n"
  | "withheld_below_display_min_n"
  | "suppressed"
  | "no_data";

export interface Cell {
  value: number | null;
  n: number | null;
  status: CellStatus;
  display: string;
  disclosure?: "accounting";
}

export interface DimValue {
  value: string | number | null;
  label: string;
}

export interface TargetCell {
  target_code: string | null;
  threshold: number | null;
  approaching_from?: number | null;
  target_type?: string | null;
  status: string | null;
  status_label: string | null;
  gap?: number | null;
}

export interface Row {
  dimensions: Record<string, DimValue>;
  values: Record<string, Cell>;
  target?: Record<string, TargetCell | null>;
}

export interface MetricMeta {
  key: string;
  display_name: string;
  type: string;
  unit: string;
  description: string;
  aggregation: string;
  quantile: number | null;
  min_n_display: number;
  disclosure: string;
  target_comparable: boolean;
}

export interface Definition {
  kind: string;
  code: string;
  display_name: string;
  population_label?: string;
  known_limitation?: string;
}

export interface Limitation {
  source: string;
  text: string;
}

export interface QualityContext {
  available: boolean;
  scope?: string;
  population?: Cell;
  eligible?: Cell;
  excluded?: Cell;
  exclusion_rate?: Cell;
  flagged_eligible?: Cell;
  scope_note?: string;
}

export interface Result {
  query_id: string;
  request: {
    metrics: string[];
    dimensions?: string[];
    tat_definition?: string;
    pathway?: string;
    filters?: Record<string, string[]>;
    order_by?: { by: string; direction: string };
    limit?: number;
    compare_to_target?: boolean;
  };
  metrics: MetricMeta[];
  definition: Definition | null;
  dimensions: { key: string; label: string }[];
  filters_applied: { dimension: string; label: string; values: DimValue[] }[];
  rows: Row[];
  totals: Row | null;
  truncated: boolean;
  target?: unknown;
  limitations?: Limitation[];
  quality_context?: QualityContext;
}

export interface Series {
  parameter: string;
  value: string;
  label: string;
  result: Result;
}

export type FilterMode = "sliced" | "highlight" | "fixed" | "not_sliced" | "not_applicable";

export interface Visual {
  key: string;
  title: string;
  visual: string;
  question: string;
  why: string;
  note: string | null;
  result?: Result;
  series?: Series[];
  filter_modes?: Record<string, { mode: FilterMode; reason: string | null }>;
}

export interface PageFilterValue {
  value: string;
  label: string;
  slice: string;
}

export interface PageFilter {
  dimension: string;
  label: string;
  description: string;
  values: PageFilterValue[];
}

export interface ProductPage {
  product: string;
  title: string;
  purpose: string;
  audience: "public";
  filters: PageFilter[];
  unsliced_note?: string | null;
  visuals: Visual[];
  disclosure?: unknown;
}

export interface SlicePage {
  product: string;
  filter: { dimension: string; value: string; label: string };
  /** Compact: only query_id, request, filters_applied, rows, totals, sample_size, truncated. */
  visuals: Record<string, { result?: Partial<Result>; series?: { value: string; result: Partial<Result> }[] }>;
}

export interface DesignTokens {
  status: Record<string, { light: string; dark: string; icon: string; text: string }>;
  categorical: { light: string; dark: string }[];
  sequential_blue: string[];
  neutral: Record<string, { light: string; dark: string; pattern?: string }>;
}

export interface Registry {
  counts: { metrics: number; dimensions: number; products: number; visuals: number };
  metrics: Record<string, { display_name: string; description: string; type: string; unit: string }>;
  dimensions: Record<string, { label: string; description: string }>;
  parameters: {
    tat_definitions: Record<string, { code: string; display_name: string; population_label: string; known_limitation: string }>;
    pathways: Record<string, { code: string; display_name: string }>;
  };
  targets: {
    target_code: string;
    tat_definition: string;
    segment: string | null;
    threshold: number;
    target_type_label: string;
    applicability: string;
  }[];
  data_tiers: Record<string, { label: string; scope_note: string }>;
  disclosure: {
    public_min_cell_size: number;
    suppressed_display: string;
    suppressed_status: string;
    notes: string[];
  };
  calendar_rule: string;
  design_tokens: DesignTokens;
  interpretation: { metric_types: Record<string, string>; allowed: string[]; not_allowed: string[] };
}

export interface DisclosureAudit {
  method: string;
  result: string;
  patient_derived_cells: number;
  withheld_cells: number;
  withheld_primary: number;
  withheld_complementary: number;
  audited_counts: number;
  audit_rounds: number;
}

export interface Manifest {
  format: string;
  format_version: number;
  generated_at: string;
  data_tier: { code: string; label: string; scope_note: string };
  generated_from: {
    dbt_invocation_id: string;
    pipeline_run_completed_at: string;
    datasets: { dataset: string; version: string }[];
  };
  pipeline: {
    relations_by_type: Record<string, number>;
    tests_passed: number;
    tests_warned: number;
    tests_failed: number;
    tests_skipped: number;
  };
  contains_row_level_data: false;
  disclosure: { public_min_cell_size: number; rule: string; audit: DisclosureAudit; policy: string };
  products: string[];
  files: Record<string, { sha256: string; bytes: number }>;
}

export interface TestSuiteCounts {
  tests: number;
  passed: number;
  failures: number;
  errors: number;
  skipped: number;
}

export interface BuildInfo {
  built_at: string;
  commit: string | null;
  workflow_run: string | null;
  test_suites: Record<string, TestSuiteCounts>;
}

/** analytical_assurance.json: written by the build from its own assurance suites (ADR-012). */
export interface AnalyticalAssurance {
  format: string;
  status: "passed" | "failed";
  public_wording: { calculation_verification: string; analytical_checks: string };
  contract_version: string;
  build: { commit: string | null; generated_at: string };
  standard: string;
  calculations_tested: string[];
  quantile_definition: string;
  engines_compared: { engine: string; compared_with: string; warehouses?: string[]; requests?: number; datasets?: number }[];
  fixtures: { file: string; values_checked_by_reference: number }[];
  format_equivalence: string[];
  randomized_datasets: { count?: number; base_seed?: number; lab?: number; ed?: number; rows?: number | null };
  comparisons: Record<string, number> & { total: number };
  failed_comparisons: number;
  max_abs_difference: Record<string, number>;
  tolerance: { absolute: number; relative: number };
  invariants: { checked: number; failed: number | null };
  interpretation: { comparisons: number; failures: number | null; checks: string };
  problems: string[];
}
