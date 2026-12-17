# Dashboard requirements (for Phase 5; nothing here is built yet)

These requirements constrain the future dashboard so it can only show what the Phase 3 model supports, in a form that cannot mislead. The dashboard reads governed metrics ([metrics.md](metrics.md)) through the Phase 4 API. It never reads raw or staging tables.

## 1. Every chart answers one stated question

Each visual carries a title phrased as the question it answers, the metric keys it uses, the TAT definition, the eligible n, and the data tier ("Open demo, 100 patients"). A chart that cannot name its question is not built.

| Visual | Use it for | Example question (supported today) | Data product |
|---|---|---|---|
| **KPI card** | One headline number, with n, its definition and the target band | "What is the median ED length of stay, and how many stays is it based on?" | `tat_median_minutes`, `tat_eligible_volume` on `fct_turnaround_times` |
| **Bar / column** | Comparing a metric across a few categories | "How does median collection → first result differ between STAT and ROUTINE?" | `tat_median_minutes` by `lab_priority_key` |
| **Horizontal bar** | Ranked comparisons with long labels | "Which lab tests (or care units) have the longest median time to result?" | `tat_median_minutes` by `itemid` (`LAB_RESULT_COLLECT_TO_AVAILABLE`) or `care_unit_key` |
| **Stacked bar** | Composition of a total that really adds up | "How is admitted-patient ED time split between arrival → admission and admission → departure?" | `stage_mean_minutes` / `stage_share_of_path_time` (means, complete paths) |
| **Line** | A value across an **ordered, non-calendar** axis | "How does median ED length of stay change across the hour of arrival?" | `tat_median_minutes` by `start_hour_of_day` |
| **Pie / donut** | **True part-to-whole of one population only**, at most 5 slices | "What share of the lab first-result population is eligible vs excluded, by reason?" | `tat_exclusion_rate` by reason |
| **Scatter** | The relationship between two per-workflow durations | "Do stays with a later first lab also have a longer length of stay?" | `fct_ed_visits` (`arrival_to_first_lab_minutes` vs `ed_los_minutes`), eligible rows |
| **Heatmap** | Two categorical axes | "How does median collection → first result vary by hour of collection × priority?" | `tat_median_minutes` by `start_hour_of_day` × `lab_priority_key` |
| **Histogram** | The shape of one duration distribution | "How are ED lengths of stay distributed; how long is the tail?" | eligible `tat_minutes`, binned at query time |
| **Box plot** | Comparing distributions (median, IQR, P90 whiskers) across segments | "How do ED length-of-stay distributions differ by acuity?" | eligible `tat_minutes` by `acuity_key` |
| **Workflow-stage visual** (stage bar or waterfall) | Stages of one pathway, in order, summing to the total | "Where does time go in the lab result pathway?" | `fct_workflow_stage_durations` (means / sums only) |
| **Population funnel / waterfall** | Source → staged → workflows → population → eligible | "How many specimens reached the metric, and why were others excluded?" | `ops_tat_population_funnel`, `ops_tat_reconciliation` |
| **Detailed table** | Drill-through to workflows behind a number | "Which specimens exceeded the review threshold?" | `fct_lab_specimens`, `fct_turnaround_times` (no clinical values exist to show) |
| **Target / reference line** | A configured target on a bar, line, histogram or box plot | "How does the STAT first-result distribution sit against its demo target?" | `target_threshold_minutes`, labelled "Demo target" |

Rules for the visuals:

- **Pie / donut only for a true part-to-whole of one population.** Never for durations, never across definitions, never with more than five slices.
- **Stacked bars of stages use means or sums.** Never stack medians: stage medians do not add up to the median total (metrics.md §6).
- **Box plots and histograms** are computed from eligible detail rows at query time. Box whiskers show P10 and P90 and are labelled as such.
- **Small n.** Follow the small-n rule (metrics.md §1): no median or mean for n < 10, no P90 for n < 30. Show "n too small" instead.
- **Proxies are labelled.** Admission-based intervals carry "proxy: hospital admission time, not decision time". Pyxis intervals carry "Pyxis charting, not administration".

## 2. Colour semantics

| Meaning | Colour role | Always paired with |
|---|---|---|
| Within target (`within_target`) | Green | the label "Within target" and a ✓ icon |
| Approaching target (`approaching_target`, between the amber point and the threshold) | Amber | the label "Approaching target" and a ! icon |
| Outside target (`outside_target`) | Red | the label "Outside target" and a ✕ icon |
| Comparison or context (other segments, reference series) | Neutral grey or blue | a legend entry |

- Colour is **never the only indicator**: band names, icons or patterns always accompany it.
- Palettes must meet WCAG 2.2 AA contrast (4.5:1 for text, 3:1 for graphic elements) and stay distinguishable under common colour-vision deficiencies. The green/red pair is chosen for that, not with default library colours.
- Status colours are used **only** for target status. Categories (acuity, priority, care unit) use a neutral categorical palette, so "red" always means "outside target".
- Every target shown is labelled with its type. All current targets read "Demo target".

## 3. No calendar-trend charts

MIMIC dates are shifted per patient (ADR-002). The dashboard therefore has:

- no date picker, date filter, date axis, weekday or day-of-week heatmap, month, quarter, season or year trend;
- no "vs previous period" or "vs same period last year" comparison.

**Allowed analysis dimensions:**

- hour of day, shift and day-part (`dim_time_of_day`);
- acuity, lab priority, arrival mode, disposition (for ED length of stay), care unit, lab category and lab test;
- era (`anchor_year_group`), only on full data and only after the ADR-002 era method is built. It is never shown on the demo.

Line charts use only ordered, non-calendar axes (hour of day, ordered stages).

## 4. Public no-login recruiter demo

- The public build runs on the **open demos only** (ADR-001, ADR-004). There is no login, no credentialed data and no PHI.
- It opens on a guided overview, then the questions above. Every page shows "Open MIMIC demo (100 patients, ODbL). Illustrative; not BIDMC performance."
- Every number links to its definition, population, exclusions and limitation (`dim_tat_definition`, metrics.md) and to its reconciliation funnel.
- Data-quality and pipeline status are visible in the product, not hidden: `ops_data_quality_flags` and `mart_pipeline_status` (rows per layer, tests passed and warned, run time).
- Nothing is deployed before Phase 5 and an explicit go-ahead.
