# Dashboard requirements (implemented in Phase 5: `web/`, [ADR-009](adr/ADR-009-static-dashboard-delivery.md))

This is the build specification for the H-Analyze dashboard. It is written so that a Power BI, Tableau or React developer can build every page without inventing a number, a colour or an interaction. The dashboard shows **governed results only**: every visual is a request in [`analytics/metrics/products.yml`](../analytics/metrics/products.yml), run by the governed query engine ([analytical-api-contract.md](analytical-api-contract.md), [ADR-007](adr/ADR-007-semantic-metrics-layer.md)). The dashboard never reads raw, staging or fact tables, never computes a statistic itself and never re-aggregates one.

> **The dashboard and AI consume governed analytical results. They do not reinvent metrics.**

Two ways to feed it, with the same JSON shapes:

| Mode | Source | Used for |
|---|---|---|
| **Static snapshot** | `h-analyze export-dashboard` → `generated/dashboard/` (manifest, registry, one file per page) | The public, no-login application. No server, no database, no credentials. |
| **Live engine** | `AnalyticsEngine.query(request)` behind a thin adapter (later phase) | Local analysis; interactive filters beyond the precomputed ones. |

---

## 1. Global page rules

Every page, every visual:

1. **A title phrased as the question it answers** (the `question` field of the visual). A visual that cannot name its question is not built.
2. **The tier banner** on every page, from `data_tier.label`: "MIMIC-IV Open Sample · Public Analytics", with `scope_note` on hover or in a footer. Never "hospital", "BIDMC performance" or "benchmark".
3. **n on every statistic.** Each value cell carries `n`; show it under or beside the value ("66 min · n = 9,202").
4. **The definition on every TAT visual** (`definition.display_name`, with `known_limitation` one click away). Proxy measures carry their proxy label ("proxy: hospital admission time, not the decision to admit").
5. **Cell status is rendered, never hidden** (§6): `suppressed` shows "Suppressed" (one form for primary and complementary withholding); `withheld_below_display_min_n` shows "n too small"; `no_data` shows "–".
6. **Limitations and quality context are one click away** from every visual: `limitations[]`, `quality_context` (population, eligible, excluded, exclusion rate, reasons, kept flags).
7. **No calendar anything** (§9).
8. **No patient-level views** in the public demo (§8).

---

## 2. Pages

The page list is fixed. Each page is one data product. The chart-to-question matrix (§4) lists every governed visual a product publishes; all of them are exported, disclosure-controlled and available to Ask H-Analyze as evidence. How a page **arranges** them is presentation only, defined in [`web/src/lib/layout.ts`](../web/src/lib/layout.ts): labelled sections, alternate views of one question behind a toggle (one card), a collapsed **More detail** block for reconciliation, audit and context views, and an `omitted` list for results already shown elsewhere, each with where. Ask deep links to a visual behind a toggle or in More detail open it; links to an omitted visual land on the retained card that answers the same question. A unit test (`web/tests/unit/layout.test.ts`) checks that every published visual is placed or omitted and that every Ask deep link resolves.

### 2.1 Executive Overview (`executive_overview`)

*How long do ED stays and lab results take, and where does the sample fall against illustrative targets?*

| Section | Content |
|---|---|
| Summary | KPI cards: ED visits (+ admitted share), ED LOS median / P90 with target chip, lab specimens (+ complete result sets), lab first-result median / P90 / within-target share |
| Key findings | The interpretation of each chart below, in page order, with its supporting figure and action category ([executive-presentation.md](executive-presentation.md)) |
| Performance drivers | Column: ED LOS by acuity with the illustrative-target line · Column: lab first result by priority with the STAT and routine illustrative-target markers |
| Targets and workflow | Donut: ED stays by illustrative-target status · Stage bar: admitted ED pathway by stage |

Not shown here because the same results have their own home: slowest care units, care-unit scatter and the priority × hour heatmap (Laboratory Performance), the lab exclusion KPI and the eligibility table (Data Quality & Pipeline). No previous-period comparison, no "vs last month" deltas: there is no valid period (ADR-002).

### 2.2 ED Flow (`ed_flow`)

*Where does time go in the ED, and how does it differ by acuity, arrival mode and disposition?*

| Section | Content |
|---|---|
| Summary | KPI cards: ED visits, ED length of stay (with within-target share) |
| Performance | Column: ED LOS by acuity · Horizontal bar: ED LOS by **Arrival mode \| Disposition** (toggle) |
| Distribution | **Histogram \| Box plot** by acuity (toggle) |
| Operational patterns | Column: ED milestones · Column: arrivals and admitted share by shift |
| More detail | Milestone coverage table |

The ED target-status donut is the same governed result as the Executive Overview donut, so it is not repeated here.

### 2.3 Laboratory Performance (`lab_performance`)

*How long do results take, for which priorities, tests, categories and care units, and when?*

| Section | Content |
|---|---|
| Summary | KPI cards: specimens (+ complete result sets), collection to first result (median, P90, within-target share) |
| Performance | Column: **First and last \| First-to-last spread** by priority (toggle) · Stacked bar: illustrative-target status by priority |
| Distribution and comparison | **Histogram \| Box plot** of first result (toggle) · Column: first result by **Category \| Shift** (toggle) |
| Operational patterns | Care units: **Ranking \| Volume vs TAT** (horizontal bar or scatter, toggle; the scatter carries the correlation note) · Horizontal bar: slowest tests · **Result time by hour \| Collections by hour** (heatmap or hour profile, toggle) |
| More detail | Priority and category detail table · specimen context table · exclusions by reason |

The overall target-status donut is not repeated: the stacked bar shows the same statuses within each priority and the KPI gives the overall share.

### 2.4 Workflow Bottlenecks (`workflow_bottlenecks`)

*Where does measurable healthcare workflow time accumulate?*

| Section | Content |
|---|---|
| Pathways | Stage bar: admitted ED pathway, **Mean \| Total** (toggle) · Stage bar: lab pathway, **Mean \| Total** (toggle); each card shows its complete-path n |
| Stages by group | Stacked bar: ED stage minutes by acuity · Stacked bar: lab stage minutes by priority |

A fixed note on the page: **"Stage means are additive; medians are not."** Only complete paths, where every stage is measurable, are included (stated in each pathway card's complete-path n and in About & technical proof).

### 2.5 Data Quality & Pipeline (`data_quality`)

*Can these numbers be trusted, and what did the pipeline do with every record?*

| Section | Content |
|---|---|
| Data health | Rows loaded, rows lost, data-test warnings (with passed / failed), excluded workflows for the two headline measures |
| Material findings | The three source data-quality findings and how the pipeline treats them |
| Pipeline status | Lineage from the open demo to this dashboard (rows per layer, dbt test totals) |
| Technical detail (collapsed) | Source reconciliation table · exclusion rate by measure · exclusions by reason table · source-to-metric funnel (**ED length of stay \| Laboratory turnaround** toggle) · eligibility accounting table · data-quality warnings ranked · lab first-result exclusions by reason and priority · relations and tests by layer |

The three known demo warnings (hadm/disposition mismatch, Pyxis charted outside the ED window, admission before ED arrival) are shown as **documented source realities**, not failures. The pipeline run time (`generated_from.pipeline_run_completed_at`) is the build time, not data freshness: the demo sources are static, versioned files.

### 2.6 Ask H-Analyze (`#/ask`, Phase 6)

*Ask a question about the governed metrics; see the evidence behind every number.* Full specification: [ask-h-analyze.md](ask-h-analyze.md) and [ADR-010](adr/ADR-010-ask-h-analyze.md).

- **Title and subtitle.** The title is "Ask H-Analyze". The subtitle is "Ask questions about the governed healthcare metrics in this demonstration. Every numerical answer is grounded in approved analytical results." It is never called a clinical AI assistant.
- **Header strip.** A three-item trust line: Governed metrics · Evidence for every number · Disclosure-safe. The input hint states that each question maps to a registered intent, never to free SQL.
- **Layout.**
  - Conversation in the main column: question bubbles, answer cards and starter chips (six first; the rest under "More questions to try", and all of them again after the first answer).
  - Evidence panel on the right from 1000 px, sticky. Below 1000 px the evidence collapses under each answer as a disclosure.
  - The tier badge "MIMIC-IV Open Sample · Public Analytics" and "Session only · cleared on refresh" sit in the conversation bar, with **Clear conversation**.
- **Answer card.**
  - Order: Answer (one sentence) → small visual or figure list → withheld groups (named, not ranked) → points → Interpretation → Limitation(s) → suggested or clarification buttons → "View this in <page>" and "Show evidence".
  - A follow-up is tagged "Follow-up · used the previous question". Typo corrections are shown ("Read as: …").
- **Small visuals**, only when they add something; a single figure gets none:
  - comparison and ranking: horizontal bars, with value text, n and illustrative-target status in words and icon;
  - bottleneck: a stage split of mean pathway time with a legend;
  - target share: a meter.
  - Bars use the accent colour; a reference "All records" bar is neutral grey; stage segments use the categorical order with 2 px gaps.
- **Evidence panel.**
  - Per source result: a data-quality line, then each evidence object (metric, group, display, target status, n, filter, metric key, source query id) and the tier.
  - It lists withheld groups, snapshot metadata and documentation links, and the result limitations (collapsed).
  - "How H-Analyze interpreted this question" shows intent, class, metric, definition, dimension, filters, query id, context and recognised terms.
  - "How H-Analyze answered" shows the steps.
  - No SQL and no rows.
- **Deep links.** `#/<page>?<dimension>=<value>&focus=<visual>` applies the page filter, then scrolls to the visual, focuses it and highlights it. `focus` is never treated as a filter.
- **Accessibility.**
  - The input is labelled, and Enter sends; focus stays in the input.
  - A polite live region announces "Answer: …" and "Conversation cleared."
  - The evidence panel uses headings, and chart bars are decorative beside visible text.
  - Status is shown in words and an icon, never colour alone.
- **Performance.** The page is a lazily loaded bundle. It fetches `ask/registry.json` once and only the evidence files an answer needs.

---

## 3. Visual forms

The forms are a closed set; `visual_rules` in `products.yml` encodes the shape rules and the registry validator rejects a product visual that breaks them.

| Form | Use it for | Rules |
|---|---|---|
| **KPI card** | One headline statistic | No grouping. Value, n, definition, and a target chip (icon + text + colour) when compared with a target. |
| **Column** | A few ordered or short categories; grouped columns for 2 series (e.g. first vs last result) | Zero baseline. Target as a labelled reference line ("Illustrative target 60 min"). Ordinal categories keep their order. |
| **Horizontal bar** | Rankings and long labels (tests, care units, reasons, measures) | Sorted by the value; top-N stated in the title ("Top 15"); n beside each bar. |
| **Stacked bar** | Composition within groups that genuinely adds up (counts by status; mean stage minutes) | Counts or additive metrics only (validator-enforced). Never medians or percentiles. 2 px surface gap between segments. |
| **Donut** | A genuine part-to-whole of one population with ≤ 5 closed categories (target status: within / approaching / outside / excluded / no target) | Count metrics only, closed value lists only (validator-enforced). Never for rankings, durations, long lists or anything over time. Centre label: population n. Equivalent fallback: a single segmented bar. |
| **Scatter** | Relationship between two metrics across groups (care units) | One point per **group**, never per patient in public. Point size fixed; n in the tooltip. Mandatory note: *"Correlation is not causation."* At most 3 categorical colours. |
| **Heatmap** | One statistic over two categorical axes (priority × hour, part of day × acuity) | Sequential single-hue ramp; the value printed in each cell; suppressed or small-n cells hatched with their status text. Never weekday × hour or any calendar axis. |
| **Histogram** | Shape of one duration distribution | Bands from `duration_bin_edges` (0, 15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440+ min); eligible rows only; target as a vertical reference line. Bands are unequal: label each band and show counts, not a density curve. |
| **Box plot** | Comparing distributions across a few segments | Box = P25–P75, line = median, whiskers = **P10 and P90** (labelled as such, not 1.5 IQR). All five from detail rows at query time. |
| **Hour profile** | A value across hour of day (00–23) | The only line-like chart allowed. The axis is hour of day, explicitly not a date. Marked "hour of the start event". |
| **Stage bar** | Stages of one pathway in order | Means, sums or shares only; complete paths only; the total labelled; the medians caption on the page. |
| **Funnel** | Source rows → staged → workflows → population → excluded / eligible | Ordered steps; units differ (rows vs workflows) and are labelled per step. |
| **Table** | Exact numbers for audit context | Right-aligned tabular figures; status text for every withheld cell; sortable columns. |

Removed from the Phase 3 draft: the per-workflow scatter and the "drill-through to specimens" table. Both would show patient-level rows, which the public demo does not do (§8).

---

## 4. Chart-to-question matrix

Generated from `analytics/metrics/products.yml` (`uv run h-analyze metrics docs`); every planned visual is listed. `vary` visuals run one governed request per TAT definition or pathway and show the definition as the leading category; nothing is combined across runs.

<!-- BEGIN GENERATED: chart-matrix (h-analyze metrics docs; edit analytics/metrics/*.yml, not this) -->
| Page | Visual | Question | Metric(s) | Dimension(s) | Form | Why this form |
|---|---|---|---|---|---|---|
| Executive Overview | ED visits | How many ED stays does this sample contain? | `ed_visit_volume`, `ed_admitted_share` | - | kpi | A single headline count; the tier label beside it says it is a sample, not hospital volume. |
| Executive Overview | ED length of stay | How long does a typical ED stay take, and how long do the slowest 10% take? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume`, `tat_within_target_rate` @ `ED_ARRIVAL_TO_DEPARTURE` | - | kpi | Median and P90 side by side show the typical case and the tail; the chip shows the illustrative-target status. |
| Executive Overview | Lab specimens and results | How many specimens are analysed, and what share has a complete result set? | `lab_specimen_volume`, `lab_result_completeness_rate` | - | kpi | Sets the scale for every lab statistic on the page. |
| Executive Overview | Lab collection to first result | How long from specimen collection to the first available result? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume`, `tat_within_target_rate` @ `LAB_COLLECT_TO_FIRST_RESULT` | - | kpi | Same median/P90 pairing as ED LOS, so both headline TATs read the same way. |
| Executive Overview | Lab first-result exclusions | How much of the lab population is excluded from the first-result statistics? | `tat_exclusion_rate`, `tat_excluded_volume`, `tat_population_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | - | kpi | An exclusion indicator next to the headline TATs keeps the denominator honest. |
| Executive Overview | ED LOS by acuity | Do higher-acuity patients stay longer or shorter in the ED? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | acuity | column | Ordered acuity categories; median and P90 as paired columns against the illustrative target line. |
| Executive Overview | First result by priority vs illustrative target | Do STAT specimens get results faster than routine ones, and does each meet its illustrative target? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority | column | Few categories with a target marker per bar; columns compare magnitudes directly. |
| Executive Overview | Slowest care units for first result | Which care units wait longest for a first lab result? | `tat_median_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | care_unit | horizontal_bar | A ranking of many unordered units; horizontal bars keep long names readable, never a pie. |
| Executive Overview | ED stays by target status | What share of eligible ED stays is within, approaching or outside the illustrative target? | `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | target_status | donut | Every eligible stay has exactly one status, so the slices form a true whole. |
| Executive Overview | Care-unit volume vs median first result | Do busier care units get first results faster or slower? | `tat_eligible_volume`, `tat_median_minutes` @ `LAB_COLLECT_TO_FIRST_RESULT` | care_unit | scatter | Two measures per unit; a scatter shows the relationship without implying a cause. |
| Executive Overview | Median first result by priority and collection hour | At which collection hours are first results slowest for each priority? | `tat_median_minutes` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority, hour_of_day | heatmap | Priority x hour grid; hour of day survives date shifting, calendar dates do not. |
| Executive Overview | Admitted ED pathway by stage | For admitted patients, how is ED time split between arrival-to-admission and admission-to-departure? | `stage_mean_minutes`, `stage_share_of_path_time`, `complete_path_volume` @ `ED_ADMITTED_PATHWAY` | workflow_stage | stage_bar | Stage means add up to the mean total over complete paths, so a stage bar is a valid decomposition. |
| Executive Overview | Eligibility by measure | How much of each measure's population is eligible, and how much is excluded? | `tat_population_volume`, `tat_eligible_volume`, `tat_excluded_volume`, `tat_exclusion_rate` | tat_definition (9 runs) | table | Exact pipeline accounting with denominators; a table is the honest form for audit context. |
| ED Flow | ED visits | How many ED stays are in this view, and what share was admitted? | `ed_visit_volume`, `ed_admitted_share` | - | kpi | The denominator of every ED statistic on the page. |
| ED Flow | ED length of stay | How long is a typical stay, how long is the tail, and how many meet the illustrative target? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume`, `tat_within_target_rate` @ `ED_ARRIVAL_TO_DEPARTURE` | - | kpi | Median, P90 and within-target share together, each with its n. |
| ED Flow | ED LOS by acuity | Do higher-acuity patients stay longer or shorter in the ED? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | acuity | column | Ordered acuity categories on the x-axis; median and P90 as paired columns. |
| ED Flow | ED LOS by arrival mode | Do ambulance arrivals stay longer than walk-ins? | `tat_median_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | arrival_mode | horizontal_bar | Unordered categories with readable labels; sorted by median. |
| ED Flow | ED LOS by disposition | How does length of stay differ between admitted, discharged and transferred patients? | `tat_median_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | disposition | horizontal_bar | Unordered categories, sorted by median, with n on each bar. |
| ED Flow | ED LOS distribution | What does the full distribution of ED stays look like? | `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | duration_band | histogram | Shows the skew and long tail that make P90 so much larger than the median; coarse bands suit 222 stays. |
| ED Flow | ED LOS spread by acuity | How spread out are ED stays within each acuity level? | `tat_p10_minutes`, `tat_p25_minutes`, `tat_median_minutes`, `tat_p75_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | acuity | box_plot | Quartiles and P10/P90 whiskers show spread and skew that a single median hides. |
| ED Flow | ED milestones | How long until admission, departure after admission, the first lab and the first Pyxis charting? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` | tat_definition (4 runs) | column | Four milestones side by side, each with its own population, n and illustrative target where one exists. |
| ED Flow | ED stays by target status | What share of eligible ED stays is within, approaching or outside the illustrative target? | `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | target_status | donut | Every eligible stay has exactly one status, so the slices form a true whole. |
| ED Flow | Arrivals and admissions by shift | On which shift do patients arrive, and what share is admitted? | `ed_visit_volume`, `ed_admitted_share` | shift | column | Three ordered shifts; hour of day survives date shifting, calendar dates do not. |
| ED Flow | Milestone coverage | How many stays have a lab collected or a medication charted during the stay? | `ed_visit_volume`, `ed_first_lab_coverage_rate`, `ed_pyxis_chart_coverage_rate`, `ed_admitted_share` | - | table | Coverage explains why milestone populations are smaller than all stays. |
| Laboratory Performance | Specimens | How many specimens are in this view, and what share has a complete result set? | `lab_specimen_volume`, `lab_result_completeness_rate` | - | kpi | The denominator behind every lab statistic on the page. |
| Laboratory Performance | Collection to first result | How long until the first result, and what share meets its priority's illustrative target? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume`, `tat_within_target_rate` @ `LAB_COLLECT_TO_FIRST_RESULT` | - | kpi | Median, P90 and within-target share together, each with its n. |
| Laboratory Performance | First and last result by priority | Do STAT specimens get first and last results faster than routine ones? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` | tat_definition (2 runs), lab_priority | column | STAT vs ROUTINE columns for both milestones, against each priority's illustrative target. |
| Laboratory Performance | First result by target status | What share of eligible specimens is within, approaching or outside its illustrative target? | `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | target_status | donut | Each eligible specimen has exactly one status, so the slices form a true whole. |
| Laboratory Performance | Target status by priority | Within each priority, how are specimens split across illustrative-target statuses? | `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority, target_status | stacked_bar | Part-to-whole within each priority; the two priorities have different illustrative targets. |
| Laboratory Performance | First result by care unit | Which care units wait longest for a first result? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | care_unit | horizontal_bar | Many unordered units; sorted horizontal bars with n. Select a unit to see its numbers. |
| Laboratory Performance | Slowest tests | Which individual tests take longest from collection to result? | `tat_median_minutes`, `tat_eligible_volume` @ `LAB_RESULT_COLLECT_TO_AVAILABLE` | lab_test | horizontal_bar | A ranked list of many categories; horizontal bars with n, never a pie. |
| Laboratory Performance | Median first result by priority and collection hour | At which collection hours are results slowest for each priority? | `tat_median_minutes` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority, hour_of_day | heatmap | Priority x hour grid; hour of day is valid under date shifting. |
| Laboratory Performance | First-result distribution | What does the distribution of time to first result look like? | `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | duration_bin | histogram | Shows the bulk and the tail in one view. |
| Laboratory Performance | First-result spread by priority | How variable is time to first result within each priority? | `tat_p10_minutes`, `tat_p25_minutes`, `tat_median_minutes`, `tat_p75_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority | box_plot | Quartiles and whiskers expose the long routine tail. |
| Laboratory Performance | Care-unit volume vs median first result | Do busier care units have slower or faster results? | `tat_eligible_volume`, `tat_median_minutes` @ `LAB_COLLECT_TO_FIRST_RESULT` | care_unit | scatter | Two measures per unit; a scatter shows the relationship without implying a cause. |
| Laboratory Performance | First result by lab category | Do chemistry and hematology differ in time to first result? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_category | column | Few categories, compared directly. |
| Laboratory Performance | First result by shift | Are results slower on the night shift? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | shift | column | Three ordered shifts compared directly. |
| Laboratory Performance | Specimen collections by hour | When are specimens collected? | `lab_specimen_volume` | hour_of_day | hour_profile | A 24-hour volume profile that explains the workload behind the heatmap. |
| Laboratory Performance | First-to-last result spread | Once the first result is out, how long until the last one, by priority? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_FIRST_TO_LAST_RESULT` | lab_priority | column | Spread is a distinct measure (often 0), so it gets its own view. |
| Laboratory Performance | Priority and category detail | For each priority and category, what are n, median, P90 and the share within illustrative target? | `tat_eligible_volume`, `tat_median_minutes`, `tat_p90_minutes`, `tat_within_target_rate` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority, lab_category | table | Exact numbers with n and illustrative-target status, for readers who want the detail behind the charts. |
| Laboratory Performance | Specimen context | How complete and how attributable are the specimens behind these statistics? | `lab_specimen_volume`, `lab_result_completeness_rate`, `lab_point_of_care_like_share`, `lab_care_unit_attribution_rate`, `lab_ed_attribution_rate` | - | table | Completeness and attribution rates qualify every lab number above. |
| Laboratory Performance | Exclusions by reason | Why are specimens excluded from time to first result? | `tat_excluded_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | exclusion_reason | horizontal_bar | A few reasons ranked by count; whole-definition accounting, shown exactly. |
| Workflow Bottlenecks | Complete paths | How many workflows have every stage measured? | `complete_path_volume` | pathway (2 runs) | kpi | The denominator of every stage figure on the page. |
| Workflow Bottlenecks | Admitted ED pathway, mean minutes per stage | For admitted ED patients, how is the mean stay split between arrival-to-admission and admission-to-departure? | `stage_mean_minutes`, `stage_share_of_path_time`, `complete_path_volume` @ `ED_ADMITTED_PATHWAY` | workflow_stage | stage_bar | Stage means add up to the mean total over complete paths, so a stage bar is a valid decomposition. |
| Workflow Bottlenecks | Lab pathway, mean minutes per stage | For specimens, how is the time split between waiting for the first result and the rest? | `stage_mean_minutes`, `stage_share_of_path_time`, `complete_path_volume` @ `LAB_SPECIMEN_RESULT_PATHWAY` | workflow_stage | stage_bar | Same valid decomposition for the lab pathway. |
| Workflow Bottlenecks | Admitted ED pathway, total stage minutes | Where does the most total ED time accumulate? | `stage_total_minutes`, `stage_share_of_path_time` @ `ED_ADMITTED_PATHWAY` | workflow_stage | stage_bar | Totals show the absolute size of each stage; shares are printed beside them. |
| Workflow Bottlenecks | Lab pathway, total stage minutes | Where does the most total lab time accumulate? | `stage_total_minutes`, `stage_share_of_path_time` @ `LAB_SPECIMEN_RESULT_PATHWAY` | workflow_stage | stage_bar | Totals and shares for the lab pathway, on the same footing as the ED pathway. |
| Workflow Bottlenecks | ED stage minutes by acuity | Does the stage split differ by acuity? | `stage_mean_minutes` @ `ED_ADMITTED_PATHWAY` | acuity, workflow_stage | stacked_bar | Stacked mean stage minutes per acuity level; each stack is that level's mean total. |
| Workflow Bottlenecks | Lab stage minutes by priority | Does the stage split differ between STAT and routine specimens? | `stage_mean_minutes` @ `LAB_SPECIMEN_RESULT_PATHWAY` | lab_priority, workflow_stage | stacked_bar | Stacked mean stage minutes per priority; each stack is that priority's mean total. |
| Data Quality & Pipeline | Source rows | How many source rows were loaded, how many reached staging, and were any lost? | `pipeline_raw_rows`, `pipeline_staged_rows`, `pipeline_rows_lost` | - | kpi | Reconciliation in three numbers; rows lost must be 0. |
| Data Quality & Pipeline | dbt tests | How many data tests passed, warned or failed in the last build? | `pipeline_tests_passed`, `pipeline_tests_warned`, `pipeline_tests_failed` | - | kpi | Test results of the build that produced every number on this site. |
| Data Quality & Pipeline | Relations and tests by layer | How many rows does each layer hold, and how many tests passed or warned? | `pipeline_relation_rows`, `pipeline_tests_passed`, `pipeline_tests_warned`, `pipeline_tests_failed` | pipeline_layer | column | Six ordered layers from raw to ops. |
| Data Quality & Pipeline | Source reconciliation | Does every raw row reach staging? | `pipeline_raw_rows`, `pipeline_staged_rows`, `pipeline_rows_lost` | source_table | table | Raw, staged and lost rows per source table; rows lost must be 0. |
| Data Quality & Pipeline | Data-quality warnings | Which relations have warning-severity tests that found rows? | `pipeline_tests_warned` | pipeline_node | horizontal_bar | Ranked warnings; these are documented source realities, not failures. |
| Data Quality & Pipeline | ED source findings | How often does an admission link contradict the ED disposition, and how often is Pyxis charted outside the stay? | `ed_hadm_disposition_mismatch_rate`, `ed_pyxis_outside_window_rate` | - | kpi | Two Phase 3 findings as governed rates with their bases; both are kept and flagged, not deleted. |
| Data Quality & Pipeline | Admission before arrival | How many admitted stays record a hospital admission before ED arrival? | `tat_excluded_volume`, `tat_population_volume` @ `ED_ARRIVAL_TO_ADMISSION` | - | kpi | The third Phase 3 finding; such stays are excluded from arrival-to-admission only (negative duration). |
| Data Quality & Pipeline | Exclusion rate by measure | Which measures lose the largest share of their population to exclusions? | `tat_exclusion_rate`, `tat_population_volume` | tat_definition (9 runs) | horizontal_bar | One rate per measure, ranked; long measure names stay readable on a horizontal axis. |
| Data Quality & Pipeline | Eligibility accounting | For each measure, how do population, eligible and excluded reconcile, and how many eligible rows are flagged? | `tat_population_volume`, `tat_eligible_volume`, `tat_excluded_volume`, `tat_exclusion_rate`, `tat_flagged_volume` | tat_definition (9 runs) | table | population = eligible + excluded, exactly; flagged rows stay in every statistic. |
| Data Quality & Pipeline | Exclusions by reason | Why are rows excluded from each measure? | `tat_excluded_volume` | tat_definition (5 runs), exclusion_reason | table | Every exclusion carries a reason code from seed_dq_reason_codes; none is silent. |
| Data Quality & Pipeline | ED LOS source-to-metric funnel | From source rows to eligible stays, where do rows leave the ED LOS statistic? | `funnel_row_count` @ `ED_ARRIVAL_TO_DEPARTURE` | funnel_step | funnel | Ordered steps with counts; the funnel is the lineage of one metric. |
| Data Quality & Pipeline | Lab first-result funnel | From source rows to eligible specimens, where do rows leave the lab statistic? | `funnel_row_count` @ `LAB_COLLECT_TO_FIRST_RESULT` | funnel_step | funnel | Same lineage view for the main lab measure. |
| Data Quality & Pipeline | Lab first-result exclusions by reason and priority | Which exclusion reasons affect which priorities? | `tat_excluded_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority, exclusion_reason | stacked_bar | Excluded counts stacked by reason within each priority; a patient-attribute breakdown, so small cells are withheld. |
<!-- END GENERATED: chart-matrix -->

---

## 5. Colour system

One central token set: `design_tokens` in `products.yml`, exported in `registry.json`. Values are the validated reference palette of the data-visualisation method used for this spec; light and dark are separately selected steps, not an automatic inversion.

### 5.1 Status (reserved for target status)

| Status | Light | Dark | Icon | Text | Meaning |
|---|---|---|---|---|---|
| `within_target` | `#0aac23` | `#0aac23` | ✓ check | Within target | ≤ threshold × approaching band (90%) |
| `approaching_target` | `#fbb315` | `#fbb315` | ▲ triangle | Approaching target | above the band, ≤ threshold |
| `outside_target` | `#dc3c3d` | `#dc3c3d` | ✕ cross | Outside target | above the threshold |
| `excluded` | `#c2c2c2` | `#474747` | – dash | Excluded | not used for the statistic |
| `no_target` | `#e7e7e7` | `#303030` | none | No target | no target applies |

- **Colour is never the only indicator.** Every status shows its icon and its text label. The amber and green fills are below 3:1 on a white surface by design, so the icon + label pairing is required, not optional; text inside a status fill uses `#0b0b0b` on amber and `#ffffff` otherwise.
- Status colours are used **only** for target status. A category (acuity, priority, care unit) never uses green, amber or red as an identity colour, so red always means "outside target".
- Every target carries its type label: all current targets read **"Illustrative target (not a clinical standard)"**.

### 5.2 Categories, magnitude and neutrals

| Role | Light | Dark |
|---|---|---|
| Categorical slots 1–8 (fixed order, never cycled) | `#257de0` `#f47230` `#00b894` `#f2a600` `#ee7fac` `#008a17` `#6a4ce2` `#ec4647` | `#338ced` `#e76624` `#00a888` `#d28e05` `#e24d8b` `#0aac23` `#9887ef` `#eb6263` |
| Sequential (heatmaps), one hue light → dark | `#cce3fd` → `#0e3d7e` (7 steps) | same ramp, validated on the dark surface |
| Surface / page | `#ffffff` / `#f9f9f9` | `#191919` / `#0b0b0b` |
| Text / secondary text | `#191919` / `#666666` | `#efefef` / `#9c9c9c` |
| Gridline / axis | `#e7e7e7` / `#c2c2c2` | `#303030` / `#474747` |
| Suppressed or small-n cell | page colour + 45° hatch + status text | same |

- Categorical colours follow the **entity**, not its rank: STAT is always slot 1 and ROUTINE slot 2, on every page and under every filter.
- More than 8 categories (tests, care units) are never coloured by category: they are ranked bars in one colour.
- Scatter, small multiples and any chart where all pairs of colours must be told apart use at most the first 3 slots.
- Values and labels are written in text tokens, never in the series colour.
- One axis per chart: never a dual-axis chart. Minutes and shares go in separate charts.

---

## 6. Small n, withheld cells and suppression

| Cell status | Shown as | Why |
|---|---|---|
| `ok` | value + n | |
| `below_display_min_n` (internal only) | value + n + "unstable (n < 10 / 30)" | median or mean below n 10, P90 below n 30 |
| `withheld_below_display_min_n` (public) | "n too small" | same rule, public output |
| `suppressed` (public) | "Suppressed", hatched, no number | Withheld under the small-cell policy (1–10 records, or needed so another withheld value cannot be recovered) |
| `no_data` | – | no eligible rows in the group |

A suppressed or withheld cell is still a cell: it keeps its place in the axis, the table and the heatmap so the absence is visible. Target status is not shown for a withheld value.

---

## 7. Cross-filtering

- **Page filters** sit in one row above the charts. A page offers only dimensions that apply to at least one visual on it: hour of day, shift, part of day, acuity, arrival mode, disposition (ED); lab priority, lab category, care unit (lab).
- **Compatibility is decided by the contract, not the UI.** A filter is sent to a visual only if its request accepts it (the engine answers `invalid_dimension_for_metric` otherwise). A visual that does not accept the active filter shows a visible badge, "Not filtered by lab priority (not applicable to ED measures)", instead of silently ignoring it.
- **Click-to-filter:** clicking a bar or cell of a dimension sets that page filter; every compatible visual re-queries with it. Statistics are recomputed from detail rows for the new filter (live mode) or come from a precomputed filtered request (static mode); they are never derived from the unfiltered numbers on screen.
- **Static snapshot limit:** the static recruiter build ships only the precomputed requests in `products.yml`. Its filters are limited to segments already present as a dimension of a precomputed visual (highlighting within a chart); new combinations need the live engine.
- Filters on calendar concepts do not exist (§9). Filter values are validated against the dimension's allowed values (`invalid_filter_value` otherwise), so a stale or mistyped care-unit key cannot silently return zeros.

## 8. Drill-down

| Path | Steps | Visual at each step |
|---|---|---|
| Lab | care unit → lab category → lab test | horizontal bar → column → horizontal bar (per-result definition) |
| ED | acuity → arrival mode → workflow stage | column → horizontal bar → stage bar (admitted pathway) |
| Quality | measure → exclusion reason | horizontal bar → table |

- Each step is a new governed request with one more filter (for example `care_unit = X`, then grouped by `lab_category`), so every level is computed from detail rows.
- Drill-down stops at group level. **There is no patient-, stay-, specimen- or result-level drill-down in the public demo**, and the snapshot contains no row identifiers (the export refuses if any appear).
- Small cells are more likely at deeper levels; the suppression and small-n rules apply at every level.

## 9. No calendar analysis

MIMIC dates are shifted per patient (ADR-002). The dashboard has no date picker, date filter, date axis, weekday or weekend view, week, month, quarter, season or year trend, and no "vs previous period" or "vs last year" comparison. The engine rejects all of these with `calendar_analysis_unavailable`:

> Calendar trend analysis is unavailable for this dataset because patient dates are shifted. Use hour of day, shift, acuity, priority, care unit or other supported dimensions.

Allowed: hour of day, shift, part of day, acuity, lab priority, arrival mode, disposition, care unit, lab category, lab test, workflow stage, target status, exclusion reason.

## 10. Data boundary and static recruiter strategy

- **Boundary:** the dashboard depends only on the JSON contract ([analytical-api-contract.md](analytical-api-contract.md)): `manifest.json`, `registry.json`, `products/<page>.json` and the filter slices `products/<page>/<dimension>/<i>.json`, through a `DashboardDataProvider` (`StaticSnapshotProvider` now; a live adapter later returns the same result objects). Nothing in it is React-specific; Power BI or Tableau can read the same files.
- **Static fallback:** the public demo is designed to run entirely from the precomputed snapshot, served as static files with no server, no database, no login and no credentials, so it keeps working if any backend is down. The snapshot holds only small-cell-safe aggregates of the open demo tier, with labels, targets and limitations, and its manifest records the pipeline run and file checksums.
- **Durability:** the snapshot is regenerated by `h-analyze export-dashboard` from a fresh `h-analyze build` in the Pages deploy (`.github/workflows/pages.yml`), which runs only after CI succeeds on `main`. It is a generated artefact (`generated/`, `web/public/data/`, gitignored, guarded by the leak guard), never committed. If the open demo cannot be downloaded, the deploy fails and the previous site stays live; there is no fallback snapshot ([ADR-009](adr/ADR-009-static-dashboard-delivery.md)).
- **Filtering:** one page filter at a time, from pre-generated single-filter slices audited jointly with the base pages ([ADR-008](adr/ADR-008-public-disclosure-control.md)). Each chart states whether it is filtered, highlighted, shown for all records (with the reason), shows all groups, or is not applicable.

## 11. Accessibility

- WCAG 2.2 AA: text 4.5:1; status meaning never by colour alone (icon + text); keyboard access to every filter and tooltip; a "view as table" for every chart (the result rows are already tabular).
- Charts have text alternatives built from evidence objects (finding sentence, n, tier).
- Light and dark themes use their own token values (§5); `forced-colors` and print fall back to the hatch texture for status and suppression.
