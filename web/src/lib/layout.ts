// Presentation layout: how each dashboard page arranges the governed visuals it publishes.
//
// This is composition only. Every visual in a data product is still exported, disclosure-controlled,
// published in the snapshot and available to Ask H-Analyze as evidence; the layout decides where it
// appears: in a section, as an alternate view behind a toggle, in the collapsed "More detail" block,
// or not at all on this page because the same result is shown elsewhere (`omitted`, with the reason).
// Ask deep links (`focus=<visual>`) resolve through `resolveFocus`, so a link to a visual that sits
// behind a toggle or in "More detail" opens it, and a link to an omitted visual lands on the
// retained card that answers the same question (`aliases`). Metric definitions are never touched.

/** Custom panels rendered from published results (no new metrics). */
export type Panel = "lineage" | "findings" | "health";

export interface CardSpec {
  /** Stable id (the card's data-card attribute). */
  id: string;
  /** One visual key, or several alternate views of the same question behind a toggle. */
  views: string[];
  /** Toggle labels, one per view (required with more than one view). */
  labels?: string[];
  /** Full grid width. */
  wide?: boolean;
  /** A custom panel instead of a visual card; `views` lists the visuals it reads. */
  panel?: Panel;
}

export interface SectionSpec {
  label: string;
  /** Headline figures: rendered as the KPI row. */
  kpi?: boolean;
  cards: CardSpec[];
}

export interface NextLink {
  text: string;
  slug: string;
}

export interface PageLayout {
  sections: SectionSpec[];
  /** Compact links shown after the headline figures (Executive Overview only). */
  next?: NextLink[];
  /** Show the key findings briefing (interpretations of this page's charts) after the headline figures. */
  findings?: boolean;
  /** Reconciliation, audit and context views, collapsed under "More detail" (or `detailLabel`). */
  detail?: CardSpec[];
  detailLabel?: string;
  /** Visuals not shown on this page, with where the same result is shown instead. */
  omitted?: Record<string, string>;
  /** Deep-link target for a visual that has no card of its own: the visual key or panel card id that answers it. */
  aliases?: Record<string, string>;
}

const one = (key: string, wide = false): CardSpec => ({ id: key, views: [key], wide });

export const LAYOUT: Record<string, PageLayout> = {
  executive_overview: {
    sections: [
      { label: "Summary", kpi: true, cards: ["kpi_ed_visits", "kpi_ed_los", "kpi_lab_volume", "kpi_lab_first"].map((k) => one(k)) },
      { label: "Performance drivers", cards: [one("ed_los_by_acuity"), one("lab_first_by_priority")] },
      { label: "Targets and workflow", cards: [one("ed_los_target_status"), one("ed_stage_split")] },
    ],
    findings: true,
    omitted: {
      lab_first_by_care_unit: "Laboratory Performance: First result by care unit (ranking view).",
      lab_care_unit_scatter: "Laboratory Performance: First result by care unit (volume vs TAT view).",
      lab_priority_hour_heatmap: "Laboratory Performance: Median first result by priority and collection hour.",
      quality_summary: "Data Quality & Pipeline: Eligibility accounting (More detail) and Exclusion rate by measure.",
      kpi_lab_exclusions: "Data Quality & Pipeline: Exclusion rate by measure and Exclusions by reason.",
    },
  },
  ed_flow: {
    sections: [
      { label: "Summary", kpi: true, cards: [one("kpi_ed_visits"), one("kpi_ed_los")] },
      {
        label: "Performance",
        cards: [
          one("ed_los_by_acuity"),
          { id: "ed_los_by_group", views: ["ed_los_by_arrival_mode", "ed_los_by_disposition"], labels: ["Arrival mode", "Disposition"] },
        ],
      },
      {
        label: "Distribution",
        cards: [{ id: "ed_los_distribution", views: ["ed_los_histogram", "ed_los_box_by_acuity"], labels: ["Histogram", "Box plot"], wide: true }],
      },
      { label: "Operational patterns", cards: [one("ed_milestones"), one("ed_arrivals_by_shift")] },
    ],
    detail: [one("ed_coverage", true)],
    omitted: {
      ed_target_status:
        "Executive Overview: ED stays by target status (the same governed result); the within-target share is on the ED length of stay figure.",
    },
    aliases: { ed_target_status: "kpi_ed_los" },
  },
  lab_performance: {
    sections: [
      { label: "Summary", kpi: true, cards: [one("kpi_lab_volume"), one("kpi_lab_first")] },
      {
        label: "Performance",
        cards: [
          { id: "lab_result_times", views: ["lab_first_last_by_priority", "lab_result_spread"], labels: ["First and last", "First-to-last spread"] },
          one("lab_target_status_by_priority"),
        ],
      },
      {
        label: "Distribution and comparison",
        cards: [
          { id: "lab_first_distribution", views: ["lab_first_histogram", "lab_first_box_by_priority"], labels: ["Histogram", "Box plot"] },
          { id: "lab_first_by_group", views: ["lab_by_category", "lab_by_shift"], labels: ["Category", "Shift"] },
        ],
      },
      {
        label: "Operational patterns",
        cards: [
          { id: "lab_care_units", views: ["lab_by_care_unit", "lab_care_unit_scatter"], labels: ["Ranking", "Volume vs TAT"] },
          one("lab_tests_ranked"),
          {
            id: "lab_by_hour",
            views: ["lab_priority_hour_heatmap", "lab_collections_by_hour"],
            labels: ["Result time by hour", "Collections by hour"],
            wide: true,
          },
        ],
      },
    ],
    detail: [one("lab_detail_table", true), one("lab_specimen_context"), one("lab_exclusions")],
    omitted: {
      lab_target_status:
        "This page: Target status by priority (the same statuses split by priority); the overall within-target share is on the Collection to first result figure.",
    },
  },
  workflow_bottlenecks: {
    sections: [
      {
        label: "Pathways",
        cards: [
          { id: "ed_pathway", views: ["ed_stage_mean", "ed_stage_total"], labels: ["Mean", "Total"] },
          { id: "lab_pathway", views: ["lab_stage_mean", "lab_stage_total"], labels: ["Mean", "Total"] },
        ],
      },
      { label: "Stages by group", cards: [one("ed_stage_by_acuity"), one("lab_stage_by_priority")] },
    ],
    omitted: { complete_paths: "This page: the complete-path n is shown inside each pathway card." },
    aliases: { complete_paths: "ed_stage_mean" },
  },
  data_quality: {
    sections: [
      { label: "Data health", cards: [{ id: "health_summary", views: ["kpi_source_rows", "kpi_tests"], panel: "health", wide: true }] },
      {
        label: "Material findings",
        cards: [{ id: "source_findings", views: ["finding_ed_flags", "finding_negative_admission"], panel: "findings", wide: true }],
      },
      { label: "Pipeline status", cards: [{ id: "pipeline_lineage", views: [], panel: "lineage", wide: true }] },
    ],
    // Reconciliation, exclusion tables, the funnel and layer diagnostics: analyst detail, one click away.
    detail: [
      one("source_reconciliation"),
      one("exclusion_rates"),
      one("exclusion_reasons", true),
      { id: "funnel", views: ["funnel_ed_los", "funnel_lab_first"], labels: ["ED length of stay", "Laboratory turnaround"], wide: true },
      one("exclusion_accounting", true),
      one("pipeline_warnings"),
      one("lab_first_exclusion_reasons"),
      one("pipeline_by_layer", true),
    ],
    detailLabel: "Technical detail",
  },
};

export interface FocusTarget {
  /** Value of the data-visual attribute to scroll to. */
  target: string;
  /** Card holding it, and the view index to select when it is an alternate. */
  card: string;
  view: number;
  /** Whether "More detail" must be opened. */
  inDetail: boolean;
}

function cards(layout: PageLayout): { card: CardSpec; inDetail: boolean }[] {
  return [
    ...layout.sections.flatMap((s) => s.cards.map((card) => ({ card, inDetail: false }))),
    ...(layout.detail ?? []).map((card) => ({ card, inDetail: true })),
  ];
}

/** Where a deep-link focus key is on the page, or null when this page cannot show it. */
export function resolveFocus(layout: PageLayout, key: string): FocusTarget | null {
  const k = layout.aliases?.[key] ?? key;
  for (const { card, inDetail } of cards(layout)) {
    if (card.panel && (card.id === k || card.views.includes(k))) return { target: card.id, card: card.id, view: 0, inDetail };
    const i = card.views.indexOf(k);
    if (i >= 0) return { target: k, card: card.id, view: i, inDetail };
  }
  return null;
}

/** Every visual key the layout places (sections, toggles, panels, detail) or explicitly omits. */
export function accountedKeys(layout: PageLayout): { placed: string[]; omitted: string[] } {
  return { placed: cards(layout).flatMap(({ card }) => card.views), omitted: Object.keys(layout.omitted ?? {}) };
}
