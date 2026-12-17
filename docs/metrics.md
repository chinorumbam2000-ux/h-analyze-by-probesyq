# Governed metric catalogue (Phase 3)

This catalogue lists every metric the analytical model supports today. Each one names its source fact, grain, allowed dimensions, exclusions and limitations. Phase 4 will expose these through a semantic layer and API. Until then, this file is the contract. A metric that is not listed here is not governed and must not be shown.

The model behind it is described in [ADR-006](adr/ADR-006-analytical-model.md). The time rules are in [ADR-002](adr/ADR-002-time-and-calendar-semantics.md), and the supported events and stages in [ADR-003](adr/ADR-003-supported-workflow-stages.md).

---

## 1. Permanent rules

1. **Median and P90 are calculated from detail rows at query time.** Use `quantile_cont(tat_minutes, p)` over the eligible rows of exactly one TAT definition, at the grain the user asked for. No model, macro, seed or column may store a median or percentile for later use. This is enforced in three places:
   - `tests/test_no_preaggregation.py` scans every model and macro for percentile functions and percentile-named outputs, and every seed header for percentile columns.
   - The dbt test `assert_no_precomputed_percentiles` checks built column names in the intermediate, core and ops schemas.
   - `tests/test_percentiles.py` pins the interpolation and shows why the rule exists. On the fixture group medians 40 and 90, the median of medians is 65, while the true overall median is 60.
2. **One TAT definition per statistic.** Never pool rows of different definitions into one percentile.
3. **Eligible rows only.** Duration statistics use `is_tat_eligible = true`. Excluded rows are reported as counts and rates by reason, never silently dropped.
4. **Medians do not decompose.** Only sums and means of stages add up to a pathway total (§6).
5. **No calendar analysis.** No date, weekday, week, month, quarter, season or year grouping, filter or trend on MIMIC data (ADR-002). The only time dimension is `dim_time_of_day` (hour, shift, day-part).
6. **Small-n display rule** (enforced by the API and dashboard from Phase 4/5): show a median or mean only for n ≥ 10 and a P90 only for n ≥ 30. Otherwise show "n too small" with the count.
7. **Targets are labelled.** A `demo_target` is shown as "Demo target". It is illustrative and has no clinical or regulatory standing.
8. **Every number carries its tier.** `data_tier` (`open_demo` / `synthetic_fixture`) travels with every row. Demo values describe a 100-patient open sample, not BIDMC operations.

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

## 3. Allowed dimensions

Join keys from the facts to the dimensions in `main_core`:

| Dimension | Key | ED_VISIT definitions | LAB_SPECIMEN | LAB_RESULT |
|---|---|---|---|---|
| `dim_time_of_day` (hour, hour label, shift, day-part) | `start_hour_of_day` (`fct_turnaround_times`), `arrival_hour_of_day`, `collection_hour_of_day`, `path_start_hour_of_day` | ✓ | ✓ | ✓ |
| `dim_acuity` | `acuity_key` | ✓ | | |
| `dim_disposition` | `disposition_key` | ✓ (all-stays definitions only; the admitted population is a single disposition) | | |
| `dim_arrival_mode` | `arrival_mode_key` | ✓ | | |
| `dim_lab_priority` | `lab_priority_key` | | ✓ | ✓ |
| lab category / fluid (`dim_lab_test` attributes) | `lab_category`, `lab_fluid` | | ✓ | ✓ |
| `dim_lab_test` | `itemid` | | | ✓ |
| `dim_care_unit` | `care_unit_key` | | ✓ | ✓ |
| ED attribution | `ed_attribution_status` | | ✓ | ✓ |
| result completeness | `result_completeness_status` | | ✓ (first result) | |

**Not available:** date, weekday, week, month, quarter, season, year, comparison periods (ADR-002), and era (`dim_era` is deferred; see the ADR-002 revision).

---

## 4. Metric catalogue

Every TAT metric (A) takes one required parameter: `tat_definition_code`. Allowed dimensions follow that definition's workflow type (§3).

### A. TAT distribution metrics — source `main_core.fct_turnaround_times`

#### `tat_population_volume` — Population volume
| | |
|---|---|
| Business definition | Workflows in the definition's population, eligible or not |
| Calculation | `count(*)` where `tat_definition_code = :d` |
| Source fact / grain | `fct_turnaround_times`, one row per workflow × definition |
| Allowed dimensions | §3 for the definition's workflow type |
| Exclusions | None: this is the denominator |
| Limitations | Workflows outside the population are not in the fact; they are counted in `ops_tat_population_funnel` |

#### `tat_eligible_volume` — Eligible volume
| | |
|---|---|
| Business definition | Workflows whose duration is used in TAT statistics |
| Calculation | `count(*) filter (where is_tat_eligible)` |
| Source fact / grain | `fct_turnaround_times` |
| Allowed dimensions | §3 |
| Exclusions | Rows with any exclusion reason (§7) |
| Limitations | Always shown next to the median and P90 it supports (small-n rule) |

#### `tat_exclusion_rate` — Exclusion rate (by reason)
| | |
|---|---|
| Business definition | Share of the population not used for the TAT statistic, split by primary reason |
| Calculation | `count(*) filter (where not is_tat_eligible) / count(*)`, grouped by `exclusion_reason` |
| Source fact / grain | `fct_turnaround_times`; precomputed totals in `ops_tat_reconciliation` (counts, not percentiles) |
| Allowed dimensions | §3 |
| Exclusions | None |
| Limitations | Only the primary (lowest-precedence) reason is grouped; all reasons are in `exclusion_reasons_all` |

#### `tat_median_minutes` — Median TAT
| | |
|---|---|
| Business definition | The middle duration of eligible workflows |
| Calculation | `quantile_cont(tat_minutes, 0.5)` over eligible rows, **at query time**, at the requested grain |
| Source fact / grain | `fct_turnaround_times` |
| Allowed dimensions | §3 |
| Exclusions | Non-eligible rows |
| Limitations | Non-additive: never averaged, summed or re-medianed across groups. Linear interpolation, position 0.5 × (n − 1). n ≥ 10 to display |

#### `tat_p90_minutes` — 90th percentile TAT
| | |
|---|---|
| Business definition | The duration that 90% of eligible workflows do not exceed |
| Calculation | `quantile_cont(tat_minutes, 0.9)` over eligible rows, at query time |
| Source fact / grain | `fct_turnaround_times` |
| Allowed dimensions | §3 |
| Exclusions | Non-eligible rows. Long durations are **not** removed (that would bias P90 down); they are flagged |
| Limitations | Non-additive. n ≥ 30 to display |

#### `tat_mean_minutes` — Mean TAT
| | |
|---|---|
| Business definition | Average duration of eligible workflows |
| Calculation | `avg(tat_minutes)` over eligible rows |
| Source fact / grain | `fct_turnaround_times` |
| Allowed dimensions | §3 |
| Exclusions | Non-eligible rows |
| Limitations | Skewed by long tails (demo lab max 39,962 min). Shown beside the median, never instead of it. Additive across stages (§6) |

#### `tat_within_target_rate` — Share within target
| | |
|---|---|
| Business definition | Share of eligible workflows at or below the applicable target |
| Calculation | `avg(is_within_target::int)` over eligible rows with a target. Bands: `count(*)` by `target_band` |
| Source fact / grain | `fct_turnaround_times` (`target_code`, `target_threshold_minutes`, `target_band`) |
| Allowed dimensions | §3, but a segment target (e.g. `lab_priority`) is only meaningful within that segment |
| Exclusions | Non-eligible rows; definitions with no target |
| Limitations | All current targets are **demo targets** (§5) |

#### `tat_review_flag_rate` — Review-flag rate
| | |
|---|---|
| Business definition | Share of eligible rows flagged for review: zero duration where implausible, or above the definition's review threshold |
| Calculation | `avg(is_zero_duration_flagged::int)`, `avg(exceeds_review_threshold::int)` over eligible rows |
| Source fact / grain | `fct_turnaround_times`; totals in `ops_data_quality_flags` |
| Allowed dimensions | §3 |
| Exclusions | Non-eligible rows |
| Limitations | Flags only: flagged rows stay in every statistic |

### B. Stage decomposition — source `main_core.fct_workflow_stage_durations`

#### `stage_mean_minutes` — Mean stage duration
| | |
|---|---|
| Business definition | Average time spent in one stage of a pathway, over complete paths |
| Calculation | `avg(stage_minutes)` where `is_complete_path`, by `stage_code` |
| Source fact / grain | `fct_workflow_stage_durations`, one row per workflow × stage |
| Allowed dimensions | Those of the pathway's workflow type (§3), via `path_start_hour_of_day`, `acuity_key`, `arrival_mode_key`, `lab_priority_key`, `lab_category`, `care_unit_key` |
| Exclusions | Paths where any stage or the total is not eligible |
| Limitations | Means of stages add up to the mean path total on the same complete paths. Stage **medians do not** |

#### `stage_share_of_path_time` — Stage share of pathway time (bottleneck share)
| | |
|---|---|
| Business definition | Share of total pathway time spent in each stage |
| Calculation | `sum(stage_minutes) / sum(path_total_minutes)` over complete paths. Equivalently the stage mean ÷ total mean. Shares of a pathway sum to 100% |
| Source fact / grain | `fct_workflow_stage_durations` (sum `path_total_minutes` over the rows of one stage, so each path is counted once) |
| Allowed dimensions | As `stage_mean_minutes` |
| Exclusions | Incomplete paths |
| Limitations | Time-weighted: long paths dominate. Not "where the median patient waits". The ED pathway's stages are proxies (admittime) |

#### `complete_path_volume` — Complete paths
| | |
|---|---|
| Business definition | Workflows with every stage and the total eligible |
| Calculation | `count(distinct workflow_id) filter (where is_complete_path)` per pathway |
| Source fact / grain | `fct_workflow_stage_durations` |
| Allowed dimensions | As above |
| Exclusions | n/a |
| Limitations | Always shown next to stage metrics: it is their denominator |

### C. ED visit metrics — source `main_core.fct_ed_visits`

#### `ed_visit_volume` — ED visits
| | |
|---|---|
| Business definition | ED stays |
| Calculation | `count(*)` |
| Source fact / grain | `fct_ed_visits`, one row per stay |
| Allowed dimensions | `arrival_hour_of_day` (→ `dim_time_of_day`), `acuity_key`, `disposition_key`, `arrival_mode_key` |
| Exclusions | None |
| Limitations | Volume by hour is allowed; volume by date is not (ADR-002) |

#### `ed_admitted_share` — Admitted share
| | |
|---|---|
| Business definition | Share of ED stays in the admitted population (disposition ADMITTED with a linked admission) |
| Calculation | `avg(is_in_admitted_population::int)` |
| Source fact / grain | `fct_ed_visits` |
| Allowed dimensions | As `ed_visit_volume`, except disposition |
| Exclusions | None |
| Limitations | Stays with a `hadm_id` but another disposition are **not** counted (`is_hadm_disposition_mismatch`, 22 in the demo, mostly observation stays) |

#### `ed_first_lab_coverage_rate` — Stays with an ED lab
| | |
|---|---|
| Business definition | Share of ED stays with at least one specimen collected during the stay |
| Calculation | `avg((n_attributed_lab_specimens > 0)::int)` |
| Source fact / grain | `fct_ed_visits` |
| Allowed dimensions | As `ed_visit_volume` |
| Exclusions | None |
| Limitations | Time-window attribution. A specimen inside two overlapping stays counts for neither |

#### `ed_pyxis_chart_coverage_rate` — Stays with Pyxis medication charting
| | |
|---|---|
| Business definition | Share of ED stays with at least one Pyxis medication record charted during the stay |
| Calculation | `avg((n_pyxis_rows_within_stay > 0)::int)` |
| Source fact / grain | `fct_ed_visits` |
| Allowed dimensions | As `ed_visit_volume` |
| Exclusions | None |
| Limitations | Pyxis covers medications dispensed through Pyxis only. Charting is not administration. Rows charted outside the stay are counted separately (`n_pyxis_rows_outside_stay`) |

### D. Lab metrics — sources `main_core.fct_lab_specimens`, `main_core.fct_lab_results`

#### `lab_specimen_volume` / `lab_result_volume` — Lab volumes
| | |
|---|---|
| Business definition | Specimens collected / result rows produced |
| Calculation | `count(*)` on the respective fact |
| Source fact / grain | `fct_lab_specimens` (one per specimen) / `fct_lab_results` (one per result row) |
| Allowed dimensions | `collection_hour_of_day`, `lab_priority_key`, `lab_category`, `care_unit_key`, `ed_attribution_status`; results also `itemid` |
| Exclusions | None |
| Limitations | No result values are modelled (minimisation) |

#### `lab_result_completeness_rate` — Complete result sets
| | |
|---|---|
| Business definition | Share of specimens whose every result has an availability time |
| Calculation | `avg((result_completeness_status = 'complete')::int)`; also counts by status (complete / partial / none) |
| Source fact / grain | `fct_lab_specimens` |
| Allowed dimensions | As lab volumes |
| Exclusions | None |
| Limitations | `storetime` absence can mean the result was cancelled or never stored; the source does not say which |

#### `lab_point_of_care_like_share` — Point-of-care-like share
| | |
|---|---|
| Business definition | Share of specimens in categories excluded from central-lab TAT (Blood Gas) |
| Calculation | `avg((scope_exclusion_reason = 'point_of_care_like')::int)` |
| Source fact / grain | `fct_lab_specimens` |
| Allowed dimensions | As lab volumes |
| Exclusions | None |
| Limitations | Category-based inference (NULL priority, about 2-minute results in the demo), not a documented POC flag |

#### `lab_care_unit_attribution_rate` / `lab_ed_attribution_rate` — Attribution coverage
| | |
|---|---|
| Business definition | Share of specimens attributed to exactly one care unit / one ED stay |
| Calculation | `avg((care_unit_attribution_status = 'attributed')::int)`; `avg((ed_attribution_status = 'attributed')::int)` |
| Source fact / grain | `fct_lab_specimens` |
| Allowed dimensions | `collection_hour_of_day`, `lab_priority_key`, `lab_category` |
| Exclusions | None |
| Limitations | The two rules differ by design (ADR-006 §8) and can disagree at a boundary |

### E. Data quality and pipeline — sources `main_ops.*`

#### `dq_flagged_rate` — Data-quality flag rate
| | |
|---|---|
| Business definition | Rows carrying a given exclusion reason, attribution outcome or quality flag, out of the base rows of its scope |
| Calculation | `flagged_rows / base_rows` (stored counts; the rate is a simple ratio, not a percentile) |
| Source fact / grain | `ops_data_quality_flags`, one row per reason × scope |
| Allowed dimensions | `reason_code`, `reason_kind`, `scope_code` |
| Exclusions | None: zero counts are listed |
| Limitations | Describes this build's data only |

#### `pipeline_rows_lost` / `pipeline_tests_failed` — Pipeline health
| | |
|---|---|
| Business definition | Raw rows not reaching staging; failing data tests of the last build |
| Calculation | `sum(rows_lost)` in `ops_source_reconciliation`; `sum(n_tests_failed)` in `mart_pipeline_status` |
| Source fact / grain | One row per source table / per relation |
| Allowed dimensions | `layer`, `node_name` |
| Exclusions | None |
| Limitations | `pipeline_run_completed_at` is the run time, **not** source freshness: demo sources are static, versioned files |

---

## 5. Targets

`analytics/dbt/seeds/seed_tat_targets.csv` (ADR-006 §10). Each row holds:

- `target_code` and the metric (TAT definition);
- the segment (`all` / `lab_priority` / `acuity` + value), threshold, comparison and unit;
- `target_type` (`demo_target` | `cited_standard`) and `source_citation`;
- applicability, effective context and the amber point (percent of the threshold).

A specific segment overrides `all`. Bands for colour semantics ([dashboard-requirements.md](dashboard-requirements.md)):

- `within_target`: at or below the amber point;
- `approaching_target`: above the amber point, at or below the threshold;
- `outside_target`: above the threshold.

| Target | Definition | Segment | Threshold | Type | Demo share within |
|---|---|---|---|---|---|
| `DEMO_ED_LOS` | ED length of stay | all | 360 min | Demo target | 51.4% (n = 222) |
| `DEMO_ED_ADMISSION_TO_DEPARTURE` | admission → departure | all | 120 min | Demo target | 84.7% (n = 150) |
| `DEMO_ED_FIRST_LAB` | arrival → first lab | all | 60 min | Demo target | 55.2% (n = 203) |
| `DEMO_LAB_FIRST_STAT` | collection → first result | STAT | 60 min | Demo target | 52.5% (n = 5,257) |
| `DEMO_LAB_FIRST_ROUTINE` | collection → first result | ROUTINE | 240 min | Demo target | 87.1% (n = 3,945) |

These are **illustrative demo targets**. They are not BIDMC targets, and not clinical or regulatory standards. Replacing one with a real standard requires `target_type = cited_standard` and a citation.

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
