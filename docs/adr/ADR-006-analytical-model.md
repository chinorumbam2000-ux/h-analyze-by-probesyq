# ADR-006: Analytical model (Phase 3)

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-17 |
| Amends | Master Blueprint §6 (dimensional model), §7 (metric layer); extends ADR-002 and ADR-003 |
| Evidence | Phase 3 profiling of the open demos (recorded in [metrics.md](../metrics.md)); MIMIC-IV and MIMIC-IV-ED documentation for `pyxis`, `admissions` and `transfers` |

## Context

Phase 2 built one fact table and two TAT definitions. Phase 3 adds the analytical model that dashboards, governed metrics and AI analytics will read: more TAT definitions, entity facts, dimensions, stage decomposition, targets, data-quality reporting and pipeline status. Several choices affect whether numbers are correct and comparable, so they are recorded here.

## Decisions

### 1. One interval engine

`int_turnaround_times__evaluated` is the **only** place a duration is computed. It evaluates every active row of `seed_tat_definitions.csv` for the workflows in that definition's population. Every fact reads durations from it:

- `fct_turnaround_times` holds the engine rows one-to-one.
- `fct_ed_visits`, `fct_lab_specimens` and `fct_lab_results` pivot them with the `tat_pivot` macro. `<prefix>_minutes` is filled only for eligible rows.
- `fct_workflow_stage_durations` joins them by stage.

`assert_fact_tat_columns_match_engine` fails if a pivoted value differs from the engine, or if an active definition is not exposed by an entity fact.

### 2. Populations are configuration

Each definition names a `population_code` (`seed_tat_populations.csv`); `int_workflow_populations` implements the membership rules. Workflows outside a population get no row for that definition. They are still counted, never silently dropped: `ops_tat_population_funnel` and `ops_tat_reconciliation.out_of_population_rows` report them. `assert_populations_are_implemented` catches a seed population with no rule.

### 3. Workflow types

| Type | Grain | Source |
|---|---|---|
| `ED_VISIT` | `stay_id` | `edstays` |
| `LAB_SPECIMEN` | `specimen_id` | `labevents` grouped by specimen |
| `LAB_RESULT` (new) | `labevent_id` | one `labevents` row |

The event model's `event_key` now includes the workflow type and id, because one `labevents` row feeds up to three workflow types.

### 4. Partial-results rule (lab)

A specimen's results are **complete** when every result row has `storetime`, **partial** when some have it and some do not, and **none** when no row has it (`result_completeness_status`).

| Definition | Partial specimen | No timestamp at all |
|---|---|---|
| Collection → first result | **Eligible**, flagged `partial_results_missing_storetime`. The observed first availability time is real. | `missing_end_timestamp` |
| Collection → last result | **Excluded**, `incomplete_result_set`: the true last time is unknown | `missing_end_timestamp` |
| First → last result (spread) | **Excluded**, `incomplete_result_set` | `missing_start_timestamp` |

This is driven by the seed column `requires_complete_event_set`. Partial specimens are never treated as complete.

### 5. Admission linkage

The admitted population is `disposition = 'ADMITTED'` **and** a linked admission exists (`edstays.hadm_id` → `admissions`, same patient).

- Of the 172 demo stays with a `hadm_id`, 22 have another disposition. These are mostly `EU OBSERVATION` admissions sent home. They are flagged `hadm_disposition_mismatch` and kept out of the population.
- `admissions.admittime` is documented only as "the date and time the patient was admitted to the hospital". It is never called a decision or order time: ED arrival → admission and admission → departure are labelled **proxies**.

### 6. First lab in the ED

A specimen belongs to an ED stay when its collection time falls inside `[intime, outtime]` of exactly one stay of the same patient (the Phase 2 attribution rule).

- Ambiguous specimens belong to no stay.
- Every lab category counts, Blood Gas included: a collection happened either way.
- When collection times tie, the lowest `specimen_id` wins.

`int_ed_stays__first_lab_collection` is the reusable model. `assert_first_lab_matches_milestone` checks that it agrees with the event-model milestone `ED_LAB_SPECIMEN_COLLECTED`.

### 7. Medication milestone

`pyxis` "provides information for medicine dispensations made via the Pyxis system". Its `charttime` is "the time at which the medication was charted, which is the closest approximation to the time the medication was administered".

- H-Analyze names the event `ED_PYXIS_MED_CHARTED` and the interval "ED arrival to first Pyxis medication charting".
- The words "administration" and "administered" are never used for it (`test_dispensing_record_is_never_called_administration`).
- Only rows charted inside the stay window are used.
- The 53 demo rows charted before arrival (4) or after departure (49) are kept and counted (`pyxis_outside_stay_window`).
- Medication name and GSN are not staged.

### 8. Care-unit attribution differs from ED attribution

| | ED attribution | Care-unit attribution |
|---|---|---|
| Question | Which ED visit? | Which hospital location? |
| Source | `edstays` window | `transfers` (ADT) intervals |
| Interval | closed `[intime, outtime]` | half-open `[intime, outtime)`, non-discharge rows with an `outtime` |
| 0 / 1 / >1 matches | `no_matching_ed_stay` / `attributed` / `ambiguous_stay_match` | `no_matching_transfer` / `attributed` / `ambiguous_care_unit_match` |

At most one unit is assigned per specimen. Unmatched and ambiguous specimens keep a key (`UNATTRIBUTED`, `AMBIGUOUS`) in `dim_care_unit`.

The two rules can disagree at a boundary. A specimen collected at the exact moment a patient leaves the ED belongs to the ED stay but to the receiving care unit (fixture specimen 7011). In the demo, 84 specimens fall in an ED-named care unit but in no `edstays` window.

### 9. Stage decomposition

A pathway (`seed_workflow_pathways.csv`) is a set of contiguous stages (`seed_workflow_stages.csv`). Each stage is an existing TAT definition, and the stages add up exactly to a total definition:

- **ED admitted pathway:** arrival → admission + admission → departure = ED length of stay.
- **Lab specimen result pathway:** collection → first result + first → last result = collection → last result.

`is_complete_path` is true when every stage and the total are eligible. On complete paths, `assert_stage_durations_sum_to_path_total` checks that the stages add up exactly to the total. **Sums and means** therefore decompose the total additively. **Medians and percentiles do not**:

- On the demo lab pathway the stage medians are 66 + 0, but the total median is 74.
- On the demo ED pathway the stage medians happen to add up (255 + 79 = 334). That is a coincidence, not a property, and the product never relies on it.

No stage is invented: triage, provider-seen, decision, receipt and verification times do not exist (ADR-003).

### 10. Targets

`seed_tat_targets.csv` holds:

- the metric (TAT definition), segment (`all`, `lab_priority` or `acuity`) and threshold;
- the comparison (`lte`) and unit;
- the target type: `demo_target` or `cited_standard`;
- the source citation, applicability, effective context and amber point (percent of threshold).

When applied to a TAT row, a specific segment wins over `all`. Every Phase 3 target is a `demo_target`: illustrative, with no clinical or regulatory standing, and labelled "Demo target" wherever it is shown. A `cited_standard` row must cite its source.

### 11. Pipeline status without fake freshness

After the main `dbt build`, `h_analyze.pipeline_status` reads dbt's `run_results.json` and `manifest.json`, counts rows and writes `raw_meta.dbt_node_results` and `raw_meta.relation_metrics`. Then `mart_pipeline_status` is built.

Its only timestamp is `pipeline_run_completed_at`, the run's completion time. There is no source-freshness timestamp: the open demo files are static and versioned, so their identity is the checksum in `raw_meta.load_log`.

### 12. Era dimension deferred

`dim_era` is **not built**. See the ADR-002 revision: the event-level era is a window derived from the patient's anchor, the windows of different patients overlap, and the demo has too few patients for era comparisons anyway.

## Consequences

- Adding a TAT definition means adding a seed row, a population (or reusing one), and its prefix in `tat_fact_columns`. Tests fail until all three are consistent.
- The dashboard (Phase 5) reads facts and dimensions only. Percentiles are always computed at query time from eligible rows (`docs/metrics.md`).
- On full MIMIC, `int_workflow_events__unioned` grows to about 4 events per `labevents` row (roughly 470 M rows). That is fine for a local DuckDB build but slow. Phase 4 may materialise lab events incrementally.
