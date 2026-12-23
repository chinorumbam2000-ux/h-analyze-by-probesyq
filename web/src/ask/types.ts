// Shapes of the Ask H-Analyze registry and evidence files (h-analyze export-dashboard, ADR-010).
// The registry is analytics/ask/*.yml, validated against the metric registry and published
// verbatim; evidence files are evidence objects of the published, disclosure-protected results.
import type { TargetCell } from "../data/types";

export interface Concept {
  category: string;
  phrases: string[];
  implies?: string[];
  resolve?: Record<string, string>;
  label?: string;
}

export interface Lexicon {
  concepts: Record<string, Concept>;
  values: Record<string, Record<string, string[]>>;
  followups: string[];
  no_correct: string[];
}

export interface VisualRef {
  product: string;
  visual: string;
}

export interface AlsoRef extends VisualRef {
  series?: string;
  metrics?: string[];
}

export interface Intent {
  key: string;
  class: string;
  label: string;
  example: string;
  match: { all?: string[]; any?: string[][]; not?: string[]; prefer?: string[] };
  template: string;
  source?: VisualRef;
  dimension?: string | null;
  group_dimension?: string | null;
  via_slices?: boolean;
  group_by?: "series" | null;
  statistics?: Record<string, string>;
  default_statistic?: string;
  value_statistics?: Record<string, string>;
  definitions?: Record<string, string>;
  default_definition?: string | null;
  filters?: string[];
  absorbs?: string[];
  context_metrics?: string[];
  also?: AlsoRef[];
  evidence?: string[];
  limitations?: string[];
  interpretation?: string;
  visualization?: VisualRef | "none" | null;
  dashboard?: VisualRef | "none" | null;
  // knowledge intents
  answer?: string;
  points?: string[];
  limitation?: string;
  suggestions?: string[];
  sources?: string[];
}

export interface AskRegistry {
  format: string;
  format_version: number;
  classes: Record<string, string>;
  starters: string[];
  lexicon: Lexicon;
  intents: Intent[];
  responses: Record<string, string>;
  evidence_files: Record<string, string>;
  /** Page filters of each dashboard product (for deep links). */
  page_filters: Record<string, string[]>;
}

/** One governed number (analytics/evidence.py). The only numbers an answer may state. */
export interface EvidenceObject {
  finding: string;
  metric: string;
  value: number;
  display: string;
  unit: string;
  comparison: TargetCell | null;
  dimensions: Record<string, string>;
  dimension_values: Record<string, string | number | null>;
  filters: Record<string, (string | number)[]>;
  sample_size: number;
  stability: "ok" | "unstable_small_n";
  scope: "row" | "total";
  quality_context: Record<string, string | null> | null;
  limitations: string[];
  data_tier: string;
  source_query_id: string;
  disclosure?: string;
}

/** A cell that is not shown: labels and public status only, never a number. */
export interface UnavailableCell {
  metric: string;
  dimensions: Record<string, string>;
  dimension_values: Record<string, string | number | null>;
  status: string;
  display: string;
}

/** As published: context shared by a result's evidence objects is stored once per result. */
export type CompactEvidence = Omit<EvidenceObject, "quality_context" | "limitations" | "data_tier" | "unit" | "filters">;

export interface BundleResult {
  series: string | null;
  filter: { dimension: string; value: string | number; label: string } | null;
  query_id: string;
  definition: string | null;
  data_tier: string;
  quality_context: Record<string, string | null> | null;
  limitations: string[];
  /** Full evidence objects (restored by hydrateBundle from the compact published form). */
  evidence: EvidenceObject[];
  unavailable: UnavailableCell[];
}

export interface PublishedBundle extends Omit<EvidenceBundle, "results"> {
  results: (Omit<BundleResult, "evidence"> & { evidence: CompactEvidence[] })[];
}

export interface EvidenceBundle {
  product: string;
  visual: string;
  title: string | null;
  question: string | null;
  results: BundleResult[];
}
