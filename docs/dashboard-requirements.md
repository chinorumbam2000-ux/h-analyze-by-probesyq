# Dashboard requirements (implementation spec for Phase 5; nothing here is built yet)

This is the build specification for the H-Analyze dashboard. It is written so that a Power BI, Tableau or React developer can build every page without inventing a number, a colour or an interaction. The dashboard shows **governed results only**: every visual is a request in [`analytics/metrics/products.yml`](../analytics/metrics/products.yml), run by the governed query engine ([analytical-api-contract.md](analytical-api-contract.md), [ADR-007](adr/ADR-007-semantic-metrics-layer.md)). The dashboard never reads raw, staging or fact tables, never computes a statistic itself and never re-aggregates one.

> **The dashboard and AI consume governed analytical results. They do not reinvent metrics.**

Two ways to feed it, with the same JSON shapes:

| Mode | Source | Used for |
|---|---|---|
| **Static snapshot** | `h-analyze export-dashboard` → `generated/dashboard/` (manifest, registry, one file per page) | The public, no-login recruiter demo. No server, no database, no credentials. |
| **Live engine** | `AnalyticsEngine.query(request)` behind a thin adapter (later phase) | Local analysis; interactive filters beyond the precomputed ones. |

---

## 1. Global page rules

Every page, every visual:

1. **A title phrased as the question it answers** (the `question` field of the visual). A visual that cannot name its question is not built.
2. **The tier banner** on every page, from `data_tier.label`: "Open MIMIC demo · illustrative sample", with `scope_note` on hover or in a footer. Never "hospital", "BIDMC performance" or "benchmark".
3. **n on every statistic.** Each value cell carries `n`; show it under or beside the value ("66 min · n = 9,202").
4. **The definition on every TAT visual** (`definition.display_name`, with `known_limitation` one click away). Proxy measures carry their proxy label ("proxy: hospital admission time, not the decision to admit").
5. **Cell status is rendered, never hidden** (§6): `suppressed_small_cell` shows `<11`; `withheld_below_display_min_n` shows "n too small"; `no_data` shows "–".
6. **Limitations and quality context are one click away** from every visual: `limitations[]`, `quality_context` (population, eligible, excluded, exclusion rate, reasons, kept flags).
7. **No calendar anything** (§9).
8. **No patient-level views** in the public demo (§8).

---

## 2. Pages

The page list is fixed. Each page is one data product; its visuals, in order, are listed in the chart-to-question matrix (§4).

### 2.1 Executive Overview (`executive_overview`)

*How long do ED stays and first lab results take in this sample, and how do they compare with the demo targets?*

| Row | Content |
|---|---|
| 1 | KPI cards: ED visits (+ admitted share), lab specimens, ED LOS median / P90 with target chip, lab first-result median / P90 |
| 2 | Column: lab first result by priority with the STAT (60 min) and routine (240 min) demo-target markers · Donut: ED stays by target status (5 closed parts) |
| 3 | Stacked bar: lab first result target status within each priority · Horizontal bar: share within demo target, per targeted measure |
| 4 | Table: exclusion context for all nine measures (population, eligible, excluded, rate, flagged-but-kept) |

No previous-period comparison, no "vs last month" deltas: there is no valid period (ADR-002).

### 2.2 ED Flow (`ed_flow`)

*Where does time go in the ED, and how does it differ by acuity, arrival mode and disposition?*

ED LOS by acuity (column with target line) and its box plot; by arrival mode and by disposition (sorted horizontal bars); ED LOS histogram; arrivals by hour of day (hour profile); median LOS by part of day × acuity (heatmap); admission milestones (KPI pair, labelled as proxies); arrival to first lab and to first Pyxis charting (column); first lab by acuity; milestone coverage table; stays by acuity × disposition (stacked bar).

### 2.3 Laboratory Performance (`lab_performance`)

*How long do results take, for which priorities, tests, categories and care units, and when?*

First and last result by priority (grouped columns with targets); first-result box plot by priority; first-result histogram; slowest 15 tests (horizontal bar, per-result definition); by category; by care unit (top 15, horizontal bar); care-unit volume vs median (scatter, with the correlation note); priority × collection hour (heatmap); by shift; by part of day; collections by hour (hour profile); result spread by priority; share within demo target by priority; specimen context table (completeness, POC-like share, attribution); exclusions by reason.

### 2.4 Workflow Bottlenecks (`workflow_bottlenecks`)

*Which stage of each pathway takes most of the time?*

Stage bars of **mean** minutes and share of pathway time for the ED admitted pathway and the lab pathway; total stage minutes (ED); stacked mean stage minutes by priority (lab) and by acuity (ED); complete-path counts. A fixed caption on the page: **"Stage means and sums add up to the pathway total. Medians do not, so stage medians are never stacked or summed."**

### 2.5 Data Quality & Pipeline (`data_quality`)

*Can the numbers be trusted?*

Rows and tests by layer (raw → config → staging → intermediate → core → ops); the per-relation audit table (rows in, rows out, eligible, excluded, tests passed / warned / failed); data-quality warnings ranked; source reconciliation (raw = staged, rows lost = 0); exclusions and flags by reason and scope; flagged rows by kind; source-to-metric funnels for ED LOS and lab first result; exclusion rate per measure; lab exclusions by reason × priority. The three known demo warnings (hadm/disposition mismatch, Pyxis charted outside the ED window, admission before ED arrival) are shown as **documented source realities**, not failures. The pipeline run time (`generated_from.pipeline_run_completed_at`) is the build time, not data freshness: the demo sources are static, versioned files.

### 2.6 Ask H-Analyze (future; not implemented)

A question box that answers **only from evidence objects** ([analytical-api-contract.md §9](analytical-api-contract.md)): each answer cites the metric, value, n, comparison, limitations, tier and `source_query_id` of the governed result it used. It never sees rows, never generates SQL, and refuses calendar questions with the same `calendar_analysis_unavailable` message as the engine. Not built until a later phase, and never fed credentialed rows.

---

## 3. Visual forms

The forms are a closed set; `visual_rules` in `products.yml` encodes the shape rules and the registry validator rejects a product visual that breaks them.

| Form | Use it for | Rules |
|---|---|---|
| **KPI card** | One headline statistic | No grouping. Value, n, definition, and a target chip (icon + text + colour) when compared with a target. |
| **Column** | A few ordered or short categories; grouped columns for 2 series (e.g. first vs last result) | Zero baseline. Target as a labelled reference line ("Demo target 60 min"). Ordinal categories keep their order. |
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
| Executive Overview | Lab specimens and results | How many specimens and results are analysed? | `lab_specimen_volume` | - | kpi | Sets the scale for every lab statistic on the page. |
| Executive Overview | ED length of stay | How long does a typical ED stay take, and how long do the slowest 10% take? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | - | kpi | Median and P90 side by side show the typical case and the tail; the target chip shows the demo-target status. |
| Executive Overview | Lab collection to first result | How long from specimen collection to the first available result? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | - | kpi | Same median/P90 pairing as ED LOS, so both headline TATs read the same way. |
| Executive Overview | First result by priority vs demo target | Do STAT specimens get results faster than routine ones, and does each meet its demo target? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority | column | Few categories with a target marker per bar; columns compare magnitudes directly. |
| Executive Overview | ED stays by target status | What share of ED stays is within, approaching or outside the demo target, or excluded? | `tat_population_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | target_status | donut | A genuine part-to-whole of five closed categories that sum to the population. |
| Executive Overview | Lab first result target status by priority | Within each priority, how are specimens split across target statuses? | `tat_population_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority, target_status | stacked_bar | Part-to-whole within each priority; stacking keeps the totals comparable. |
| Executive Overview | Share within demo target | For each targeted measure, what share of eligible workflows meets the demo target? | `tat_within_target_rate`, `tat_eligible_volume` | tat_definition (4 runs) | horizontal_bar | One comparable rate per measure; horizontal bars keep the long measure names readable. |
| Executive Overview | Exclusion context | How much of each measure's population is excluded from its statistics? | `tat_population_volume`, `tat_eligible_volume`, `tat_excluded_volume`, `tat_exclusion_rate`, `tat_flagged_volume` | tat_definition (9 runs) | table | Exact numbers with their denominators; a table is the honest form for audit context. |
| ED Flow | ED LOS by acuity | Do higher-acuity patients stay longer or shorter in the ED? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | acuity | column | Ordered acuity categories on the x-axis; median and P90 as paired columns. |
| ED Flow | ED LOS spread by acuity | How spread out are ED stays within each acuity level? | `tat_p10_minutes`, `tat_p25_minutes`, `tat_median_minutes`, `tat_p75_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | acuity | box_plot | Quartiles and P10/P90 whiskers show spread and skew that a single median hides. |
| ED Flow | ED LOS by arrival mode | Do ambulance arrivals stay longer than walk-ins? | `tat_median_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | arrival_mode | horizontal_bar | Unordered categories with readable labels; sorted by median. |
| ED Flow | ED LOS by disposition | How does length of stay differ between admitted, discharged and transferred patients? | `tat_median_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | disposition | horizontal_bar | Unordered categories, sorted by median, with n on each bar. |
| ED Flow | ED LOS distribution | What does the full distribution of ED stays look like? | `tat_eligible_volume` @ `ED_ARRIVAL_TO_DEPARTURE` | duration_bin | histogram | Shows skew and the long tail that make P90 so much larger than the median. |
| ED Flow | ED arrivals by hour of day | At what hours do ED patients arrive? | `ed_visit_volume` | hour_of_day | hour_profile | A 24-hour profile; hour of day survives date shifting, calendar dates do not. |
| ED Flow | Median ED LOS by part of day and acuity | Are some arrival times slower for some acuity levels? | `tat_median_minutes` @ `ED_ARRIVAL_TO_DEPARTURE` | day_part, acuity | heatmap | Two categorical axes, one colour-encoded value with the number printed in each cell. |
| ED Flow | Admission milestones (proxy) | For admitted patients, how long from arrival to the hospital admission time, and from it to ED departure? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` | tat_definition (2 runs) | kpi | Two headline proxies; their limitation (hospital admittime, not the decision to admit) is shown with them. |
| ED Flow | Arrival to first lab and first medication charting | How soon after arrival is the first lab collected and the first Pyxis medication charted? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` | tat_definition (2 runs) | column | Two milestones side by side with their own populations and n. |
| ED Flow | Arrival to first lab by acuity | Are labs collected sooner for higher-acuity patients? | `tat_median_minutes`, `tat_eligible_volume` @ `ED_ARRIVAL_TO_FIRST_LAB_COLLECTION` | acuity | column | Ordered acuity categories, with the demo target line. |
| ED Flow | Milestone coverage | How many stays have a lab collected or a medication charted during the stay? | `ed_visit_volume`, `ed_first_lab_coverage_rate`, `ed_pyxis_chart_coverage_rate`, `ed_admitted_share` | - | table | Coverage explains why milestone populations are smaller than all stays. |
| ED Flow | ED stays by acuity and disposition | How does disposition mix change with acuity? | `ed_visit_volume` | acuity, disposition | stacked_bar | Part-to-whole within each acuity level. |
| Laboratory Performance | First and last result by priority | How long until the first and the last result of a specimen, by priority? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` | tat_definition (2 runs), lab_priority | column | The gap between first and last result shows how long a specimen stays partially resulted. |
| Laboratory Performance | First-result spread by priority | How variable is time to first result within each priority? | `tat_p10_minutes`, `tat_p25_minutes`, `tat_median_minutes`, `tat_p75_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority | box_plot | Quartiles and whiskers expose the long routine tail. |
| Laboratory Performance | First-result distribution | What does the distribution of time to first result look like? | `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | duration_bin | histogram | Shows the bulk and the tail in one view. |
| Laboratory Performance | Slowest tests (median collection to result) | Which individual tests take longest from collection to result? | `tat_median_minutes`, `tat_eligible_volume` @ `LAB_RESULT_COLLECT_TO_AVAILABLE` | lab_test | horizontal_bar | A ranked list of many categories; horizontal bars with n, never a pie. |
| Laboratory Performance | First result by lab category | Do chemistry and hematology differ in time to first result? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_category | column | Few categories, compared directly. |
| Laboratory Performance | First result by care unit | Which care units see the longest time to first result? | `tat_median_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | care_unit | horizontal_bar | Many unordered units; sorted horizontal bars with n. |
| Laboratory Performance | Care-unit volume vs median time to first result | Do busier care units have slower or faster results? | `tat_eligible_volume`, `tat_median_minutes` @ `LAB_COLLECT_TO_FIRST_RESULT` | care_unit | scatter | Two measures per unit; a scatter shows the relationship without implying a cause. |
| Laboratory Performance | Median time to first result by priority and hour of collection | At which collection hours are results slowest for each priority? | `tat_median_minutes` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority, hour_of_day | heatmap | Priority x hour grid; hour of day is valid under date shifting. |
| Laboratory Performance | First result by shift | Are results slower on the night shift? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | shift | column | Three ordered shifts compared directly. |
| Laboratory Performance | First result by part of day | Does time to first result change through the day? | `tat_median_minutes`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | day_part | column | Four ordered day parts; coarser than hours, so more n per bar. |
| Laboratory Performance | Specimen collections by hour | When are specimens collected? | `lab_specimen_volume` | hour_of_day | hour_profile | A 24-hour volume profile that explains workload behind the heatmap. |
| Laboratory Performance | First-to-last result spread | Once the first result is out, how long until the last one, by priority? | `tat_median_minutes`, `tat_p90_minutes`, `tat_eligible_volume` @ `LAB_FIRST_TO_LAST_RESULT` | lab_priority | column | Spread is a distinct measure (often 0), so it gets its own view. |
| Laboratory Performance | Share within demo target by priority | What share of STAT and routine specimens meets its demo target? | `tat_within_target_rate`, `tat_eligible_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority | column | One rate per priority with its n. |
| Laboratory Performance | Specimen context | How complete and how attributable are the specimens behind these statistics? | `lab_specimen_volume`, `lab_result_completeness_rate`, `lab_point_of_care_like_share`, `lab_care_unit_attribution_rate`, `lab_ed_attribution_rate` | - | table | Completeness and attribution rates qualify every lab number above. |
| Laboratory Performance | Lab exclusions by reason | Why are specimens excluded from time to first result? | `tat_excluded_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | exclusion_reason | horizontal_bar | A few reasons ranked by count; the flagged-but-kept rows are reported separately. |
| Workflow Bottlenecks | ED admitted pathway, mean minutes per stage | For admitted ED patients, how is the mean stay split between arrival to admission and admission to departure? | `stage_mean_minutes`, `stage_share_of_path_time`, `complete_path_volume` @ `ED_ADMITTED_PATHWAY` | workflow_stage | stage_bar | Stage means add up to the mean total over complete paths, so a stage bar is a valid decomposition. |
| Workflow Bottlenecks | Lab pathway, mean minutes per stage | For specimens, how is the time split between waiting for the first result and the rest? | `stage_mean_minutes`, `stage_share_of_path_time`, `complete_path_volume` @ `LAB_SPECIMEN_RESULT_PATHWAY` | workflow_stage | stage_bar | Same valid decomposition for the lab pathway. |
| Workflow Bottlenecks | ED admitted pathway, total stage minutes | Where does the most total ED time accumulate? | `stage_total_minutes`, `stage_share_of_path_time` @ `ED_ADMITTED_PATHWAY` | workflow_stage | stage_bar | Totals show the absolute size of each stage; shares are printed beside them. |
| Workflow Bottlenecks | Lab stage minutes by priority | Does the stage split differ between STAT and routine specimens? | `stage_mean_minutes` @ `LAB_SPECIMEN_RESULT_PATHWAY` | lab_priority, workflow_stage | stacked_bar | Stacked mean stage minutes per priority; each stack is that priority's mean total. |
| Workflow Bottlenecks | ED stage minutes by acuity | Does the stage split differ by acuity? | `stage_mean_minutes` @ `ED_ADMITTED_PATHWAY` | acuity, workflow_stage | stacked_bar | Stacked mean stage minutes per acuity level. |
| Workflow Bottlenecks | Complete paths | How many workflows have every stage measured? | `complete_path_volume` | pathway (2 runs) | kpi | The denominator of every stage figure on the page. |
| Data Quality & Pipeline | Relations and tests by layer | How many rows does each layer hold, and how many tests passed or warned? | `pipeline_relation_rows`, `pipeline_tests_passed`, `pipeline_tests_warned`, `pipeline_tests_failed` | pipeline_layer | column | Six ordered layers from raw to ops. |
| Data Quality & Pipeline | Relations of the last build | For each relation, rows in, rows out, eligible, excluded and test results? | `pipeline_relation_rows`, `pipeline_input_rows`, `pipeline_eligible_rows`, `pipeline_excluded_rows`, `pipeline_tests_passed`, `pipeline_tests_warned`, `pipeline_tests_failed` | pipeline_node | table | The audit table; exact numbers per relation. |
| Data Quality & Pipeline | Data-quality warnings | Which relations have warning-severity tests that found rows? | `pipeline_tests_warned` | pipeline_node | horizontal_bar | Ranked warnings; these are documented source realities, not failures. |
| Data Quality & Pipeline | Source reconciliation | Does every raw row reach staging? | `pipeline_raw_rows`, `pipeline_staged_rows`, `pipeline_rows_lost` | source_table | table | Raw, staged and lost rows per source table; rows lost must be 0. |
| Data Quality & Pipeline | Exclusions and flags by reason | How many rows carry each exclusion, attribution outcome or quality flag, against which base? | `dq_flagged_rows`, `dq_base_rows`, `dq_flagged_rate` | dq_reason, dq_scope | table | Counts and rates with their bases; zero counts are listed so absence is visible. |
| Data Quality & Pipeline | Flagged rows by kind | How do flagged rows split between scope exclusions, data exclusions, attribution outcomes and kept quality flags? | `dq_flagged_rows` | dq_reason_kind | column | Four kinds compared directly; not a part-to-whole because one row can carry several reasons. |
| Data Quality & Pipeline | ED LOS source-to-metric funnel | From source rows to eligible stays, where do rows leave the ED LOS statistic? | `funnel_row_count` @ `ED_ARRIVAL_TO_DEPARTURE` | funnel_step | funnel | Ordered steps with counts; the funnel is the lineage of one metric. |
| Data Quality & Pipeline | Lab first-result funnel | From source rows to eligible specimens, where do rows leave the lab statistic? | `funnel_row_count` @ `LAB_COLLECT_TO_FIRST_RESULT` | funnel_step | funnel | Same lineage view for the main lab measure. |
| Data Quality & Pipeline | Exclusion rate by measure | Which measures lose the largest share of their population to exclusions? | `tat_exclusion_rate`, `tat_population_volume` | tat_definition (9 runs) | horizontal_bar | One rate per measure, ranked; long measure names stay readable on a horizontal axis. |
| Data Quality & Pipeline | Lab first-result exclusions by reason and priority | Which exclusion reasons affect which priorities? | `tat_excluded_volume` @ `LAB_COLLECT_TO_FIRST_RESULT` | lab_priority, exclusion_reason | stacked_bar | Excluded counts stacked by reason within each priority. |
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
- Every target carries its type label: all current targets read **"Demo target (illustrative, not a clinical standard)"**.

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
| `suppressed_small_cell` (public) | `<11`, hatched | 1–10 records: H-Analyze small-cell policy |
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

- **Boundary:** the dashboard depends only on the JSON contract ([analytical-api-contract.md](analytical-api-contract.md)): `manifest.json`, `registry.json` and `products/<page>.json`, or the same result objects from a live adapter. Nothing in it is React-specific; Power BI or Tableau can read the same files.
- **Static fallback:** the public demo is designed to run entirely from the precomputed snapshot, served as static files with no server, no database, no login and no credentials, so it keeps working if any backend is down. The snapshot holds only small-cell-safe aggregates of the open demo tier, with labels, targets and limitations, and its manifest records the pipeline run and file checksums.
- **Durability:** the snapshot is regenerated by `h-analyze export-dashboard` from a fresh `h-analyze build`. It is a generated artefact (`generated/`, gitignored, guarded by the leak guard), not committed. How it will be published (a release artefact or a deploy step) is a Phase 5 decision and needs an explicit go-ahead.

## 11. Accessibility

- WCAG 2.2 AA: text 4.5:1; status meaning never by colour alone (icon + text); keyboard access to every filter and tooltip; a "view as table" for every chart (the result rows are already tabular).
- Charts have text alternatives built from evidence objects (finding sentence, n, tier).
- Light and dark themes use their own token values (§5); `forced-colors` and print fall back to the hatch texture for status and suppression.
