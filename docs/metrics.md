# Governed metric catalogue

Every metric H-Analyze may show is defined once, in the machine-readable registry [`analytics/metrics/metrics.yml`](../analytics/metrics/metrics.yml), with its dimensions in [`dimensions.yml`](../analytics/metrics/dimensions.yml) and its disclosure and tier rules in [`policy.yml`](../analytics/metrics/policy.yml) ([ADR-007](adr/ADR-007-semantic-metrics-layer.md)). The query engine (`src/h_analyze/analytics`) compiles every result from those specs, and the catalogue tables in §3 and §4 are **generated from the registry** by `uv run h-analyze metrics docs`; a test fails if they drift. A metric that is not in the registry is not governed and must not be shown. Callers use the request contract in [analytical-api-contract.md](analytical-api-contract.md).

The model behind it is described in [ADR-006](adr/ADR-006-analytical-model.md). The time rules are in [ADR-002](adr/ADR-002-time-and-calendar-semantics.md), and the supported events and stages in [ADR-003](adr/ADR-003-supported-workflow-stages.md).

---

## 1. Permanent rules

1. **Median and P90 are calculated from detail rows at query time.** The engine compiles `quantile_cont(tat_minutes, p)` over the eligible rows of exactly one TAT definition, for exactly the group and filters requested. No model, macro, seed, column or registry entry may store a median or percentile for later use. Enforced by:
   - `tests/test_no_preaggregation.py`: scans every model and macro for percentile functions and percentile-named outputs, and every seed header for percentile columns;
   - the dbt test `assert_no_precomputed_percentiles`: checks built column names in the intermediate, core and ops schemas;
   - the registry validator: a distribution metric may only read a `detail: true` source (the five core facts), and no metric may read a percentile-named column;
   - `tests/test_analytics_engine.py`: engine medians and P90s equal a Python recomputation from the fixture detail rows for every group, and the overall median is not the median of the group medians;
   - `tests/test_percentiles.py`: pins the interpolation. On the fixture group medians 40 and 90, the median of medians is 65, while the true overall median is 60.
2. **One TAT definition per statistic.** A TAT request names exactly one `tat_definition`; rows of different definitions are never pooled into one percentile.
3. **Eligible rows only.** Duration statistics use `is_tat_eligible = true`. Excluded rows are reported as counts and rates by reason (`quality_context` on every TAT result), never silently dropped.
4. **Medians do not decompose.** Only sums and means of stages add up to a pathway total (§6).
5. **No calendar analysis.** No date, weekday, week, month, quarter, season or year grouping, filter or trend on MIMIC data (ADR-002). The engine rejects any such request with `calendar_analysis_unavailable`. The only time dimensions are hour of day, shift and part of day.
6. **Small-n display rule** (enforced by the engine): a median or mean needs n ≥ 10 and a P90 needs n ≥ 30 (`min_n_display`). Internal results below it are flagged `below_display_min_n`; public results withhold the value.
7. **Small-cell rule for public output:** patient-derived cells with 1 to 10 records are withheld, further cells are withheld so that none can be recovered by subtraction, and every withheld cell reads "Suppressed" ([data-policy.md](data-policy.md), [ADR-008](adr/ADR-008-public-disclosure-control.md)).
8. **Targets are labelled.** A `demo_target` is shown as "Illustrative target". It is illustrative and has no clinical or regulatory standing.
9. **Every number carries its tier.** Every result carries `data_tier` with its label ("MIMIC-IV Open Sample · Public Analytics"). Public-sample values describe a 100-patient open sample, not BIDMC operations.

---

## 2. TAT definitions (one authoritative engine)

All definitions live in `analytics/dbt/seeds/seed_tat_definitions.csv` and are evaluated only by `int_turnaround_times__evaluated`. Durations are in decimal minutes, end minus start.

| Code | Interval | Population | Support | Partial / special rule |
|---|---|---|---|---|
| `ED_ARRIVAL_TO_DEPARTURE` | `edstays.intime` → `outtime` (ED length of stay) | All ED stays | direct | |
| `ED_ARRIVAL_TO_ADMISSION` | `intime` → `admissions.admittime` | Admitted stays with linked admission | **proxy** | admittime is not a decision or order time |
| `ED_ADMISSION_TO_DEPARTURE` | `admittime` → `outtime` (boarding proxy) | Admitted stays with linked admission | **proxy** | same |
| `ED_ARRIVAL_TO_FIRST_LAB_COLLECTION` | `intime` → first collection of a specimen attributed to the stay | Stays with ≥1 attributed specimen | linkage | time-window attribution; ambiguous specimens excluded; any category |
| `ED_ARRIVAL_TO_FIRST_PYXIS_MED_CHART` | `intime` → first `pyxis.charttime` inside the stay | Stays with ≥1 in-stay Pyxis row | direct | Pyxis **charting** (dispensing system), not administration |
| `LAB_COLLECT_TO_FIRST_RESULT` | `charttime` → earliest `storetime` of the specimen | All specimens | direct | partial specimens **eligible**, flagged |
| `LAB_COLLECT_TO_LAST_RESULT` | `charttime` → latest `storetime` | All specimens | direct | partial specimens **excluded** (`incomplete_result_set`) |
| `LAB_FIRST_TO_LAST_RESULT` | earliest → latest `storetime` (result spread) | All specimens | direct | partial **excluded**; 0 is normal, not flagged |
| `LAB_RESULT_COLLECT_TO_AVAILABLE` | `charttime` → this row's `storetime` | All result rows | direct | per test (`itemid`) |

**Meaning of the lab timestamps:** `storetime` is when the result was made available in the laboratory system. It is not receipt, analysis, verification, release or EHR availability (ADR-003). `charttime` is usually specimen acquisition.

Read the definitions, with populations and limitations, from `main_core.dim_tat_definition`.

---

## 3. Dimensions

A dimension applies to a metric only where the registry says so: its source must have the column, its workflow type must match the TAT definition's, and population or definition restrictions apply (for example, disposition is not offered for the admitted population, where every row is ADMITTED). The engine rejects every other pairing with `invalid_dimension_for_metric`. Calendar dimensions do not exist.

<!-- BEGIN GENERATED: dimension-catalogue (h-analyze metrics docs; edit analytics/metrics/*.yml, not this) -->
| Key | Label | Sources | Applies to | Values | Filterable | Limitations |
|---|---|---|---|---|---|---|
| `hour_of_day` | Hour of day | `fct_turnaround_times`, `fct_workflow_stage_durations`, `fct_ed_visits`, `fct_lab_specimens`, `fct_lab_results` | all listed sources | `main_core.dim_time_of_day` | yes | Hour of the START event (arrival or collection), not of the end event. |
| `shift` | Shift | `fct_turnaround_times`, `fct_workflow_stage_durations`, `fct_ed_visits`, `fct_lab_specimens`, `fct_lab_results` | all listed sources | `main_core.dim_time_of_day` | yes | Generic shift boundaries, not a specific hospital's staffing rota. |
| `day_part` | Part of day | `fct_turnaround_times`, `fct_workflow_stage_durations`, `fct_ed_visits`, `fct_lab_specimens`, `fct_lab_results` | all listed sources | `main_core.dim_time_of_day` | yes | - |
| `acuity` | Triage acuity (ESI) | `fct_turnaround_times`, `fct_workflow_stage_durations`, `fct_ed_visits` | workflow types ED_VISIT | `main_core.dim_acuity` | yes | - |
| `arrival_mode` | Arrival mode | `fct_turnaround_times`, `fct_workflow_stage_durations`, `fct_ed_visits` | workflow types ED_VISIT | `main_core.dim_arrival_mode` | yes | - |
| `disposition` | ED disposition | `fct_turnaround_times`, `fct_ed_visits` | workflow types ED_VISIT; not population ED_STAYS_ADMITTED_WITH_LINKED_ADMISSION | `main_core.dim_disposition` | yes | Not offered for admitted-population definitions, where every row is ADMITTED. |
| `lab_priority` | Lab priority | `fct_turnaround_times`, `fct_workflow_stage_durations`, `fct_lab_specimens`, `fct_lab_results` | workflow types LAB_SPECIMEN, LAB_RESULT | `main_core.dim_lab_priority` | yes | - |
| `lab_category` | Lab category | `fct_turnaround_times`, `fct_workflow_stage_durations`, `fct_lab_specimens`, `fct_lab_results` | workflow types LAB_SPECIMEN, LAB_RESULT | distinct values of the source column | yes | A specimen carrying tests of several categories takes its lowest-sorting category. |
| `lab_test` | Lab test | `fct_turnaround_times`, `fct_lab_results` | workflow types LAB_RESULT | `main_core.dim_lab_test` | yes | Many tests have small volumes in the public sample; check n before comparing tests. |
| `care_unit` | Care unit at collection | `fct_turnaround_times`, `fct_workflow_stage_durations`, `fct_lab_specimens`, `fct_lab_results` | workflow types LAB_SPECIMEN, LAB_RESULT | `main_core.dim_care_unit` | yes | Attribution by time window. UNATTRIBUTED, AMBIGUOUS and UNNAMED are explicit members. Location at collection, not the ordering or performing department. |
| `ed_attribution` | ED attribution | `fct_turnaround_times`, `fct_lab_specimens`, `fct_lab_results` | workflow types LAB_SPECIMEN, LAB_RESULT | `attributed`, `no_matching_ed_stay`, `ambiguous_stay_match` | yes | - |
| `care_unit_attribution` | Care-unit attribution | `fct_turnaround_times`, `fct_lab_specimens`, `fct_lab_results` | workflow types LAB_SPECIMEN, LAB_RESULT | `attributed`, `no_matching_transfer`, `ambiguous_care_unit_match` | yes | - |
| `result_completeness` | Result completeness | `fct_turnaround_times`, `fct_lab_specimens` | workflow types LAB_SPECIMEN; only LAB_COLLECT_TO_FIRST_RESULT | `complete`, `partial`, `none` | yes | For TAT, only meaningful for first result; last result and spread exclude incomplete sets. |
| `workflow_stage` | Workflow stage | `fct_workflow_stage_durations` | all listed sources | `main_core.dim_workflow_stage` | yes | - |
| `exclusion_reason` | Exclusion reason | `fct_turnaround_times` | all listed sources | `point_of_care_like`, `missing_start_timestamp`, `missing_end_timestamp`, `incomplete_result_set`, `negative_duration`, `ambiguous_stay_match`, `ambiguous_care_unit_match`, `zero_duration`, `exceeds_review_threshold`, `partial_results_missing_storetime`, `duplicate_specimen_item`, `pyxis_outside_stay_window`, `hadm_disposition_mismatch` | yes | - |
| `target_status` | Target status | `fct_turnaround_times` | all listed sources | `within_target`, `approaching_target`, `outside_target`, `excluded`, `no_target` | yes | - |
| `duration_bin` | Duration band | `fct_turnaround_times` | all listed sources | bands: 0, 15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440+ min | no | Only eligible rows have a duration, so grouping by band drops excluded rows. |
| `duration_band` | Duration band (coarse) | `fct_turnaround_times` | all listed sources | bands: 0, 120, 240, 360, 480, 720+ min | no | Only eligible rows have a duration, so grouping by band drops excluded rows. |
| `dq_reason` | Data-quality reason | `ops_data_quality_flags` | all listed sources | `main_config.seed_dq_reason_codes` | yes | - |
| `dq_reason_kind` | Reason kind | `ops_data_quality_flags` | all listed sources | `scope_exclusion`, `data_exclusion`, `attribution`, `quality_flag` | yes | - |
| `dq_scope` | Flag scope | `ops_data_quality_flags` | all listed sources | distinct values of the source column | yes | - |
| `funnel_step` | Funnel step | `ops_tat_population_funnel` | all listed sources | `source_rows`, `staged_rows`, `workflow_instances`, `out_of_population`, `in_population`, `excluded`, `eligible` | yes | - |
| `source_table` | Source table | `ops_source_reconciliation` | all listed sources | distinct values of the source column | yes | - |
| `pipeline_layer` | Pipeline layer | `mart_pipeline_status` | all listed sources | `raw`, `config`, `staging`, `intermediate`, `core`, `ops` | yes | - |
| `pipeline_node` | Relation | `mart_pipeline_status` | all listed sources | distinct values of the source column | yes | - |
<!-- END GENERATED: dimension-catalogue -->

---

## 4. Metric catalogue

Metric types are a closed set: **count**, **distribution** (median, P10/P25/P75/P90, mean), **rate**, **additive** (sums and stage means) and **derived** (stage share of pathway time). Every TAT metric needs one `tat_definition`; every stage metric needs one `pathway`.

<!-- BEGIN GENERATED: metric-catalogue (h-analyze metrics docs; edit analytics/metrics/*.yml, not this) -->
#### Source `main_core.fct_turnaround_times` (one row per in-population workflow x TAT definition; requires `tat_definition`)

| Key | Name | Type | Calculation | Unit | Min n | Public |
|---|---|---|---|---|---|---|
| `tat_population_volume` | Population volume | count | count of rows where all rows | workflows | - | yes |
| `tat_eligible_volume` | Eligible volume | count | count of rows where `is_tat_eligible` | workflows | - | yes |
| `tat_excluded_volume` | Excluded volume | count | count of rows where not `is_tat_eligible` | workflows | - | yes |
| `tat_exclusion_rate` | Exclusion rate | rate | rows where not `is_tat_eligible` / rows where all rows | share | - | yes |
| `tat_flagged_volume` | Flagged eligible volume | count | count of rows where `is_tat_eligible` and (`is_zero_duration_flagged` or `exceeds_review_threshold`) | workflows | - | yes |
| `tat_review_flag_rate` | Review-flag rate | rate | rows where (`is_zero_duration_flagged` or `exceeds_review_threshold`) / rows where `is_tat_eligible` | share | - | yes |
| `tat_zero_duration_flag_rate` | Zero-duration flag rate | rate | rows where `is_zero_duration_flagged` / rows where `is_tat_eligible` | share | - | yes |
| `tat_review_threshold_flag_rate` | Above-review-threshold rate | rate | rows where `exceeds_review_threshold` / rows where `is_tat_eligible` | share | - | yes |
| `tat_median_minutes` | Median TAT | distribution | median (`quantile_cont`, linear) of `tat_minutes` over detail rows where `is_tat_eligible`, computed per requested group at query time | minutes | 10 | yes |
| `tat_p90_minutes` | P90 TAT | distribution | P90 (`quantile_cont`, linear) of `tat_minutes` over detail rows where `is_tat_eligible`, computed per requested group at query time | minutes | 30 | yes |
| `tat_p10_minutes` | P10 TAT | distribution | P10 (`quantile_cont`, linear) of `tat_minutes` over detail rows where `is_tat_eligible`, computed per requested group at query time | minutes | 30 | yes |
| `tat_p25_minutes` | P25 TAT (lower quartile) | distribution | P25 (`quantile_cont`, linear) of `tat_minutes` over detail rows where `is_tat_eligible`, computed per requested group at query time | minutes | 10 | yes |
| `tat_p75_minutes` | P75 TAT (upper quartile) | distribution | P75 (`quantile_cont`, linear) of `tat_minutes` over detail rows where `is_tat_eligible`, computed per requested group at query time | minutes | 10 | yes |
| `tat_mean_minutes` | Mean TAT | distribution | mean of `tat_minutes` where `is_tat_eligible` | minutes | 10 | yes |
| `tat_total_minutes` | Total elapsed minutes | additive | sum of `tat_minutes` where `is_tat_eligible` | minutes | - | yes |
| `tat_within_target_rate` | Share within target | rate | rows where `is_within_target` / rows where `is_tat_eligible` and `target_code` is not null | share | - | yes |

- **`tat_population_volume`**: Workflows in the TAT definition's population, eligible or not. *Excludes:* None. This is the denominator. *Limitations:* Workflows outside the population are not in the fact; ops_tat_population_funnel counts them.
- **`tat_eligible_volume`**: Workflows whose duration is used in TAT statistics. *Excludes:* Rows with any exclusion reason. *Limitations:* Always shown next to the median and P90 it supports.
- **`tat_excluded_volume`**: Workflows in the population that are not used for TAT statistics. *Excludes:* None. Group by exclusion_reason for the reasons. *Limitations:* Only the primary (lowest-precedence) reason is grouped; all reasons are in exclusion_reasons_all.
- **`tat_exclusion_rate`**: Share of the population not used for the TAT statistic. *Excludes:* None. *Limitations:* Group by exclusion_reason (with tat_excluded_volume) to see why.
- **`tat_flagged_volume`**: Eligible workflows flagged for review (implausible zero duration or above the review threshold). *Excludes:* Non-eligible rows. *Limitations:* Flags only; flagged rows stay in every statistic.
- **`tat_review_flag_rate`**: Share of eligible rows flagged for review (zero duration where implausible, or above the definition's review threshold). *Excludes:* Non-eligible rows. *Limitations:* Flags only; flagged rows stay in every statistic. The two components are separate metrics.
- **`tat_zero_duration_flag_rate`**: Share of eligible rows with an implausible duration of exactly 0 minutes. *Excludes:* Non-eligible rows. *Limitations:* Only for definitions where zero is implausible (flag_zero_duration); 0 for the others.
- **`tat_review_threshold_flag_rate`**: Share of eligible rows above the definition's review threshold (e.g. ED stay over 72 h). *Excludes:* Non-eligible rows. *Limitations:* Long durations are kept (removing them would bias P90 down); the rate makes them visible.
- **`tat_median_minutes`**: The middle duration of eligible workflows, computed at query time for the requested grouping and filters. *Excludes:* Non-eligible rows. *Limitations:* Non-additive. Never averaged, summed or re-medianed across groups. Linear interpolation, position 0.5 x (n - 1). *Notes:* comparable with targets.
- **`tat_p90_minutes`**: The duration that 90% of eligible workflows do not exceed, computed at query time. *Excludes:* Non-eligible rows. Long durations are not removed (that would bias P90 down); they are flagged. *Limitations:* Non-additive. *Notes:* comparable with targets.
- **`tat_p10_minutes`**: The duration that 10% of eligible workflows do not exceed (box-plot whisker). *Excludes:* Non-eligible rows. *Limitations:* Non-additive.
- **`tat_p25_minutes`**: Lower quartile of eligible durations (box-plot box). *Excludes:* Non-eligible rows. *Limitations:* Non-additive.
- **`tat_p75_minutes`**: Upper quartile of eligible durations (box-plot box). *Excludes:* Non-eligible rows. *Limitations:* Non-additive.
- **`tat_mean_minutes`**: Average duration of eligible workflows. *Excludes:* Non-eligible rows. *Limitations:* Skewed by long tails. Shown beside the median, never instead of it. *Notes:* comparable with targets.
- **`tat_total_minutes`**: Sum of eligible durations. Additive across groups of the same definition. *Excludes:* Non-eligible rows. *Limitations:* Scales with volume; compare shares or means, not raw totals, across groups of different size.
- **`tat_within_target_rate`**: Share of eligible workflows at or below the applicable target (row-level, segment-aware). *Excludes:* Non-eligible rows; rows with no applicable target. *Limitations:* All current targets are illustrative targets, not clinical standards.

#### Source `main_core.fct_workflow_stage_durations` (one row per pathway workflow x stage; requires `pathway`)

| Key | Name | Type | Calculation | Unit | Min n | Public |
|---|---|---|---|---|---|---|
| `stage_mean_minutes` | Mean stage duration | additive | mean of `stage_minutes` where `is_complete_path` | minutes | 10 | yes |
| `stage_total_minutes` | Total stage minutes | additive | sum of `stage_minutes` where `is_complete_path` | minutes | - | yes |
| `stage_share_of_path_time` | Stage share of pathway time | derived | sum of `stage_minutes` / sum of `path_total_minutes` where `is_complete_path` | share | - | yes |
| `complete_path_volume` | Complete paths | count | count of distinct `workflow_id` where `is_complete_path` | workflows | - | yes |

- **`stage_mean_minutes`**: Average time spent in one stage of a pathway, over complete paths. Stage means add up to the mean pathway total. *Excludes:* Paths where any stage or the total is not eligible. *Limitations:* Stage medians do NOT add up to the median total; only means and sums decompose. *Notes:* only grouped by `workflow_stage`.
- **`stage_total_minutes`**: Sum of time spent in one stage over complete paths. *Excludes:* Incomplete paths. *Limitations:* Scales with the number of complete paths. *Notes:* only grouped by `workflow_stage`.
- **`stage_share_of_path_time`**: Share of total pathway time spent in each stage (bottleneck share). Shares of one pathway sum to 100%. *Excludes:* Incomplete paths. *Limitations:* Time-weighted, so long paths dominate. It is not where the median patient waits. The ED pathway's stages are proxies (hospital admission time). *Notes:* only grouped by `workflow_stage`.
- **`complete_path_volume`**: Workflows with every stage and the pathway total eligible. The denominator of stage metrics. *Excludes:* Incomplete paths. *Limitations:* Always shown next to stage metrics.

#### Source `main_core.fct_ed_visits` (one row per ED stay)

| Key | Name | Type | Calculation | Unit | Min n | Public |
|---|---|---|---|---|---|---|
| `ed_visit_volume` | ED visits | count | count of rows where all rows | stays | - | yes |
| `ed_admitted_share` | Admitted share | rate | rows where `is_in_admitted_population` / rows where all rows | share | - | yes |
| `ed_first_lab_coverage_rate` | Stays with an ED lab | rate | rows where `n_attributed_lab_specimens` > 0 / rows where all rows | share | - | yes |
| `ed_pyxis_chart_coverage_rate` | Stays with Pyxis medication charting | rate | rows where `n_pyxis_rows_within_stay` > 0 / rows where all rows | share | - | yes |
| `ed_hadm_disposition_mismatch_rate` | Stays with an admission link but a non-admitted disposition | rate | rows where `is_hadm_disposition_mismatch` / rows where `has_hadm_id` | share | - | yes |
| `ed_pyxis_outside_window_rate` | Stays with Pyxis rows charted outside the stay | rate | rows where `n_pyxis_rows_outside_stay` > 0 / rows where `n_pyxis_rows` > 0 | share | - | yes |

- **`ed_visit_volume`**: ED stays. *Excludes:* None. *Limitations:* Volume by hour is allowed; volume by date is not (ADR-002).
- **`ed_admitted_share`**: Share of ED stays with disposition ADMITTED and a linked hospital admission. *Excludes:* None. *Limitations:* Stays with a hadm_id but another disposition (mostly observation stays) are not counted as admitted.
- **`ed_first_lab_coverage_rate`**: Share of ED stays with at least one specimen collected during the stay. *Excludes:* None. *Limitations:* Time-window attribution; a specimen inside two overlapping stays counts for neither.
- **`ed_pyxis_chart_coverage_rate`**: Share of ED stays with at least one Pyxis medication record charted during the stay. *Excludes:* None. *Limitations:* Pyxis covers medications dispensed through Pyxis only. Charting is not administration.
- **`ed_hadm_disposition_mismatch_rate`**: Share of ED stays carrying a hospital admission id whose ED disposition is not ADMITTED (or the reverse). A documented source reality (Phase 3 warning), kept and flagged. *Excludes:* Stays without an admission id. *Limitations:* The mismatch is reported, not corrected; disposition stays as recorded.
- **`ed_pyxis_outside_window_rate`**: Share of ED stays with Pyxis rows whose charting time falls outside the ED stay window (Phase 3 warning). Those rows are not counted as in-stay medication charting. *Excludes:* Stays without Pyxis rows. *Limitations:* Counts stays, not Pyxis rows. Out-of-window rows are excluded from the first-Pyxis milestone.

#### Source `main_core.fct_lab_specimens` (one row per lab specimen)

| Key | Name | Type | Calculation | Unit | Min n | Public |
|---|---|---|---|---|---|---|
| `lab_specimen_volume` | Lab specimens | count | count of rows where all rows | specimens | - | yes |
| `lab_result_completeness_rate` | Complete result sets | rate | rows where `result_completeness_status` = `complete` / rows where all rows | share | - | yes |
| `lab_point_of_care_like_share` | Point-of-care-like share | rate | rows where `scope_exclusion_reason` = `point_of_care_like` / rows where all rows | share | - | yes |
| `lab_care_unit_attribution_rate` | Care-unit attribution rate | rate | rows where `care_unit_attribution_status` = `attributed` / rows where all rows | share | - | yes |
| `lab_ed_attribution_rate` | ED attribution rate | rate | rows where `ed_attribution_status` = `attributed` / rows where all rows | share | - | yes |

- **`lab_specimen_volume`**: Lab specimens collected. *Excludes:* None. *Limitations:* No result values are modelled (minimisation).
- **`lab_result_completeness_rate`**: Share of specimens whose every result has an availability time (storetime). *Excludes:* None. *Limitations:* A missing storetime may mean a cancelled or never-stored result; the source does not say which.
- **`lab_point_of_care_like_share`**: Share of specimens in categories excluded from central-lab TAT (Blood Gas). *Excludes:* None. *Limitations:* Category-based inference (NULL priority, about 2-minute results in the public sample), not a documented POC flag.
- **`lab_care_unit_attribution_rate`**: Share of specimens attributed to exactly one care unit (transfers interval). *Excludes:* None. *Limitations:* Differs by design from ED attribution and can disagree at a boundary (ADR-006).
- **`lab_ed_attribution_rate`**: Share of specimens attributed to exactly one ED stay (stay window). *Excludes:* None. *Limitations:* Differs by design from care-unit attribution (ADR-006).

#### Source `main_core.fct_lab_results` (one row per lab result row)

| Key | Name | Type | Calculation | Unit | Min n | Public |
|---|---|---|---|---|---|---|
| `lab_result_volume` | Lab results | count | count of rows where all rows | results | - | yes |

- **`lab_result_volume`**: Lab result rows produced. *Excludes:* None. *Limitations:* No result values are modelled (minimisation).

#### Source `main_ops.ops_tat_population_funnel` (one row per TAT definition x funnel step; requires `tat_definition`)

| Key | Name | Type | Calculation | Unit | Min n | Public |
|---|---|---|---|---|---|---|
| `funnel_row_count` | Funnel rows | count | sum of `row_count` where all rows | rows | - | yes |

- **`funnel_row_count`**: Rows at each step from source file to metric for one TAT definition. *Excludes:* None. *Limitations:* Steps 1-2 count source rows; later steps count workflows. *Notes:* only grouped by `funnel_step`.

#### Source `main_ops.ops_data_quality_flags` (one row per reason code x scope)

| Key | Name | Type | Calculation | Unit | Min n | Public |
|---|---|---|---|---|---|---|
| `dq_flagged_rows` | Flagged rows | count | sum of `flagged_rows` where all rows | rows | - | no |
| `dq_base_rows` | Base rows | count | sum of `base_rows` where all rows | rows | - | no |
| `dq_flagged_rate` | Data-quality flag rate | rate | sum of `flagged_rows` / sum of `base_rows` where all rows | share | - | no |

- **`dq_flagged_rows`**: Rows carrying an exclusion reason, attribution outcome or quality flag. Zero counts are listed. *Excludes:* None. *Limitations:* Describes this build's data only.
- **`dq_base_rows`**: Rows a data-quality flag is measured against. *Excludes:* None. *Limitations:* Bases differ by scope; do not add bases across scopes.
- **`dq_flagged_rate`**: Flagged rows out of the base rows of the flag's scope. *Excludes:* None. *Limitations:* Group by reason and scope; a rate pooled across scopes mixes different bases.

#### Source `main_ops.ops_source_reconciliation` (one row per source table)

| Key | Name | Type | Calculation | Unit | Min n | Public |
|---|---|---|---|---|---|---|
| `pipeline_raw_rows` | Raw rows | count | sum of `raw_rows` where all rows | rows | - | yes |
| `pipeline_staged_rows` | Staged rows | count | sum of `staged_rows` where all rows | rows | - | yes |
| `pipeline_rows_lost` | Rows lost | count | sum of `rows_lost` where all rows | rows | - | yes |

- **`pipeline_raw_rows`**: Rows loaded from each source file. *Excludes:* None. *Limitations:* Whole-table counts of the build's sources. *Notes:* pipeline metadata (no small-cell suppression).
- **`pipeline_staged_rows`**: Rows reaching the staging model of each source table. *Excludes:* None. *Limitations:* Whole-table counts. *Notes:* pipeline metadata (no small-cell suppression).
- **`pipeline_rows_lost`**: Raw rows not reaching staging. Must be 0. *Excludes:* None. *Limitations:* Whole-table counts. *Notes:* pipeline metadata (no small-cell suppression).

#### Source `main_ops.mart_pipeline_status` (one row per relation of the main build)

| Key | Name | Type | Calculation | Unit | Min n | Public |
|---|---|---|---|---|---|---|
| `pipeline_relation_rows` | Relation rows | count | sum of `row_count` where all rows | rows | - | yes |
| `pipeline_input_rows` | Input rows | count | sum of `input_row_count` where all rows | rows | - | yes |
| `pipeline_eligible_rows` | Eligible rows | count | sum of `eligible_rows` where all rows | rows | - | yes |
| `pipeline_excluded_rows` | Excluded rows | count | sum of `excluded_rows` where all rows | rows | - | yes |
| `pipeline_tests_passed` | Tests passed | count | sum of `n_tests_passed` where all rows | tests | - | yes |
| `pipeline_tests_warned` | Tests warned | count | sum of `n_tests_warned` where all rows | tests | - | yes |
| `pipeline_tests_failed` | Tests failed | count | sum of `n_tests_failed` where all rows | tests | - | yes |

- **`pipeline_relation_rows`**: Rows in each relation (source table, seed or model) of the last build. *Excludes:* None. *Limitations:* Whole-relation counts; summing across layers counts the same records several times. *Notes:* pipeline metadata (no small-cell suppression).
- **`pipeline_input_rows`**: Sum of rows in each relation's direct parents. *Excludes:* None. *Limitations:* A join reads its parents' rows; input rows need not equal output rows. *Notes:* pipeline metadata (no small-cell suppression).
- **`pipeline_eligible_rows`**: Eligible rows of relations that carry is_tat_eligible. *Excludes:* Relations without is_tat_eligible contribute nothing. *Limitations:* Whole-relation counts. *Notes:* pipeline metadata (no small-cell suppression).
- **`pipeline_excluded_rows`**: Excluded rows of relations that carry is_tat_eligible. *Excludes:* Relations without is_tat_eligible contribute nothing. *Limitations:* Whole-relation counts. *Notes:* pipeline metadata (no small-cell suppression).
- **`pipeline_tests_passed`**: Data and unit tests that passed, attached to or reading each relation. *Excludes:* None. *Limitations:* A singular test reading several relations is counted for each of them. *Notes:* pipeline metadata (no small-cell suppression).
- **`pipeline_tests_warned`**: Warning-severity tests that found rows (surfaced data-quality findings). *Excludes:* None. *Limitations:* A singular test reading several relations is counted for each of them. *Notes:* pipeline metadata (no small-cell suppression).
- **`pipeline_tests_failed`**: Error-severity test failures of the last build. Always 0 when the build succeeded. *Excludes:* None. *Limitations:* none *Notes:* pipeline metadata (no small-cell suppression).
<!-- END GENERATED: metric-catalogue -->

---

## 5. Targets

`analytics/dbt/seeds/seed_tat_targets.csv` (ADR-006 §10). Each row holds:

- `target_code` and the metric (TAT definition);
- the segment (`all` / `lab_priority` / `acuity` + value), threshold, comparison and unit;
- `target_type` (`demo_target` | `cited_standard`) and `source_citation`;
- applicability, effective context and the amber point (percent of the threshold).

A specific segment overrides `all`. One governed status rule ([`targets.py`](../src/h_analyze/analytics/targets.py)) is used for row-level durations (the `target_status` column of `fct_turnaround_times`, which also has `excluded` and `no_target`) and for aggregate statistics such as a median; a test checks the two agree on every fixture row. Bands, with colours in [dashboard-requirements.md](dashboard-requirements.md):

- `within_target`: at or below the amber point;
- `approaching_target`: above the amber point, at or below the threshold;
- `outside_target`: above the threshold;
- `no_target`: no target applies (e.g. a lab statistic not restricted to one priority).

| Target | Definition | Segment | Threshold | Type | Demo share within |
|---|---|---|---|---|---|
| `DEMO_ED_LOS` | ED length of stay | all | 360 min | Illustrative target | 51.4% (n = 222) |
| `DEMO_ED_ADMISSION_TO_DEPARTURE` | admission → departure | all | 120 min | Illustrative target | 84.7% (n = 150) |
| `DEMO_ED_FIRST_LAB` | arrival → first lab | all | 60 min | Illustrative target | 55.2% (n = 203) |
| `DEMO_LAB_FIRST_STAT` | collection → first result | STAT | 60 min | Illustrative target | 52.5% (n = 5,257) |
| `DEMO_LAB_FIRST_ROUTINE` | collection → first result | ROUTINE | 240 min | Illustrative target | 87.1% (n = 3,945) |

These are **illustrative targets**. They are not BIDMC targets, and not clinical or regulatory standards. Replacing one with a real standard requires `target_type = cited_standard` and a citation.

---

## 6. Bottleneck foundation (additive decomposition)

Pathways and their stages (`seed_workflow_pathways.csv`, `seed_workflow_stages.csv`; ADR-006 §9):

| Pathway | Stages (in order) | Total | Demo complete paths | Demo share of time |
|---|---|---|---|---|
| ED admitted | arrival → admission (proxy); admission → departure (boarding proxy) | ED length of stay | 149 | 81.1% / 18.9% |
| Lab specimen result | collection → first result; first → last result | collection → last result | 9,003 | 70.7% / 29.3% |

On complete paths the stages add up exactly to the total (`assert_stage_durations_sum_to_path_total`). So:

- **Valid:** stage sums, stage means, stage share of pathway time. Demo ED: mean 327.6 + 76.2 = 403.8 min = mean total.
- **Invalid:** "median stage A + median stage B = median total". Demo lab: stage medians 66 + 0 = 66, but the median total is 74. The demo ED stage medians happen to add up (255 + 79 = 334), which is a coincidence. `test_stage_medians_do_not_add_up_but_means_do` shows the general case.

---

## 7. Exclusion reasons and flags (controlled vocabulary)

These come from `analytics/dbt/seeds/seed_dq_reason_codes.csv`. When several exclusion reasons apply, the one with the lowest precedence is the primary `exclusion_reason`, and all of them are in `exclusion_reasons_all`.

| Code | Kind | Precedence | Demo evidence |
|---|---|---|---|
| `point_of_care_like` | scope exclusion | 10 | 1,269 specimens / 9,329 result rows (Blood Gas) |
| `missing_start_timestamp` | data exclusion | 20 | 651 specimens for result spread (no result time at all) |
| `missing_end_timestamp` | data exclusion | 30 | 651 specimens; 992 result rows |
| `incomplete_result_set` | data exclusion | 35 | 199 specimens (last result, spread) |
| `negative_duration` | data exclusion | 40 | 1 admitted stay (admittime before ED arrival) |
| `ambiguous_stay_match` | attribution | n/a | 0 |
| `ambiguous_care_unit_match` | attribution | n/a | 0 |
| `zero_duration` | review flag | n/a | eligible rows: 3 specimens (first result), 3 (last result), 1 stay (first lab), 6 result rows |
| `exceeds_review_threshold` | review flag | n/a | 2 ED stays (> 72 h); 9 specimens (first result, > 7 days); 11 result rows |
| `partial_results_missing_storetime` | review flag | n/a | 199 specimens |
| `duplicate_specimen_item` | review flag | n/a | 0 |
| `pyxis_outside_stay_window` | quality flag | n/a | 53 of 1,082 Pyxis rows (4 before arrival, 49 after departure) |
| `hadm_disposition_mismatch` | quality flag | n/a | 22 of 172 stays with `hadm_id` |

All of them, with their counts and bases, are in `main_ops.ops_data_quality_flags`.

---

## 8. Reconciliation trace

`uv run h-analyze reconcile` prints five sections:

1. **Source → staging** (`ops_source_reconciliation`): raw rows = staged rows for every table (`rows_lost` = 0), plus the number of flagged rows.
2. **Funnel per definition** (`ops_tat_population_funnel`): source rows → staged → workflows → out of population | in population → excluded | eligible.
3. **Exclusions by reason** (`ops_tat_reconciliation`): population = eligible + Σ excluded.
4. **Fact grain:** `fct_ed_visits` = staged stays, `fct_lab_specimens` = distinct specimens, `fct_lab_results` = staged result rows.
5. **Data-quality flags** (`ops_data_quality_flags`).

Error-severity dbt tests enforce it:

- `assert_tat_reconciliation_balances`
- `assert_population_funnel_balances`
- `assert_fact_grain_reconciles_to_source`
- `assert_fact_tat_columns_match_engine`
- `assert_stage_durations_sum_to_path_total`

---

## 9. Current values on the open demo (illustrative, 100-patient demo)

| Definition | Population | Eligible | Excluded | Median / P90 (min) |
|---|---|---|---|---|
| ED_ARRIVAL_TO_DEPARTURE | 222 | 222 | 0 | 350.5 / 943.2 |
| ED_ARRIVAL_TO_ADMISSION (proxy) | 150 | 149 | 1 `negative_duration` | 255 / 613.6 |
| ED_ADMISSION_TO_DEPARTURE (proxy) | 150 | 150 | 0 | 79 / 143.5 |
| ED_ARRIVAL_TO_FIRST_LAB_COLLECTION | 203 | 203 | 0 | 50 / 177.8 |
| ED_ARRIVAL_TO_FIRST_PYXIS_MED_CHART | 175 | 175 | 0 | 113 / 305.6 |
| LAB_COLLECT_TO_FIRST_RESULT | 11,122 | 9,202 | 1,269 POC-like, 651 missing end | 66 / 173 |
| … STAT | | 5,257 | | 59 / 119 |
| … ROUTINE | | 3,945 | | 79 / 293 |
| LAB_COLLECT_TO_LAST_RESULT | 11,122 | 9,003 | 1,269 POC-like, 651 missing end, 199 incomplete | 74 / 304 |
| LAB_FIRST_TO_LAST_RESULT | 11,122 | 9,003 | 1,269 POC-like, 651 missing start, 199 incomplete | 0 / 69 |
| LAB_RESULT_COLLECT_TO_AVAILABLE | 107,727 | 97,406 | 9,329 POC-like, 992 missing end | 70 / 189 |

Out of population (counted, not in the fact):

- admitted definitions: 72 stays (50 stays without a `hadm_id`, none with an ADMITTED disposition, plus 22 `hadm_disposition_mismatch`);
- first lab: 19 stays;
- Pyxis: 47 stays.

*Derived from the MIMIC-IV-ED Demo and MIMIC-IV Clinical Database Demo (ODbL). These figures are not findings about BIDMC operations.*
