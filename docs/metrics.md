# Metrics (implemented in Phase 2)

Only what is built and tested today is listed here. The full governed metric catalogue (blueprint §7, as amended by ADR-002/003) is Phase 4 work.

## Base table

`main_core.fct_turnaround_times`: one row per workflow instance × active TAT definition, eligible or not.

| TAT definition | Start → end | Population | Eligible when |
|---|---|---|---|
| `ED_ARRIVAL_TO_DEPARTURE` (ED length of stay) | `edstays.intime` → `edstays.outtime` | All ED stays | Both times present; end ≥ start |
| `LAB_COLLECT_TO_FIRST_RESULT` | specimen `charttime` → earliest result `storetime` | All lab specimens | Not Blood Gas; ≥1 result with `storetime`; end ≥ start |

**Unit:** decimal minutes. **Meaning:** `storetime` = result *made available in the laboratory system*. It is not verification, release or EHR availability (ADR-003).

## Implemented measures

All are computed **at query time from eligible detail rows**. Nothing is pre-aggregated.

| Measure | Definition (DuckDB SQL) | Notes |
|---|---|---|
| Volume | `count(*)` for one `tat_definition_code` | Includes excluded rows |
| Eligible volume | `count(*) filter (where is_tat_eligible)` | |
| Excluded volume / exclusion rate | `count(*) filter (where not is_tat_eligible)` ÷ volume, by `exclusion_reason` | Also materialised in `ops_tat_reconciliation` |
| Median TAT | `quantile_cont(tat_minutes, 0.5)` over eligible rows | Linear interpolation; position = 0.5 × (n − 1) |
| P90 TAT | `quantile_cont(tat_minutes, 0.9)` over eligible rows | Position = 0.9 × (n − 1) |
| Mean TAT | `avg(tat_minutes)` over eligible rows | Shown beside the median, never instead of it |
| Review-flag rates | share of eligible rows with `is_zero_duration` / `exceeds_review_threshold` | Flags only; rows stay in the metrics |

### Rules

1. **One TAT definition per query.** Never mix definitions in one percentile.
2. **Percentiles are non-additive.** A median or P90 for any filter or segment is computed again from the eligible detail rows at that grain. Medians of medians are never averaged or re-medianed. `tests/test_percentiles.py` shows the difference on fixture values: group medians 37.5 and 90 give a median-of-medians of 63.75, while the true overall median is 75.
3. **Small-n display rule** (applies from Phase 4/5): median and mean need n ≥ 10, P90 needs n ≥ 30.
4. **Segments, not calendar:** group by `start_hour_of_day`, `acuity`, `disposition`, `arrival_transport`, `lab_priority`, `lab_category`, `ed_attribution_status`. No date-based grouping (ADR-002).

Reference query:

```sql
select lab_priority,
       count(*)                          as eligible_n,
       quantile_cont(tat_minutes, 0.5)   as median_min,
       quantile_cont(tat_minutes, 0.9)   as p90_min
from main_core.fct_turnaround_times
where tat_definition_code = 'LAB_COLLECT_TO_FIRST_RESULT'
  and is_tat_eligible
group by lab_priority;
```

## Exclusion reasons and flags (controlled vocabulary)

These come from `analytics/dbt/seeds/seed_dq_reason_codes.csv`. When several exclusion reasons apply to a row, the one with the lowest precedence is the primary `exclusion_reason`. All of them are listed in `exclusion_reasons_all`.

| Code | Kind | Precedence | Demo evidence |
|---|---|---|---|
| `point_of_care_like` | scope exclusion | 10 | 1,269 specimens (Blood Gas) |
| `missing_start_timestamp` | data exclusion | 20 | 0 (start columns are required) |
| `missing_end_timestamp` | data exclusion | 30 | 651 specimens without any `storetime` |
| `negative_duration` | data exclusion | 40 | 0 in the active definitions |
| `ambiguous_stay_match` | attribution (not an exclusion) | n/a | 0 |
| `zero_duration` | review flag | n/a | 3 eligible specimens |
| `exceeds_review_threshold` | review flag | n/a | 2 ED stays (> 72 h), 9 specimens (> 7 days) |
| `partial_results_missing_storetime` | review flag | n/a | 199 specimens |
| `duplicate_specimen_item` | review flag | n/a | 0 |

## Reconciliation

- `ops_source_reconciliation`: raw rows = staged rows for every source table (`rows_lost` must be 0), plus the number of rows carrying a quality flag.
- `ops_tat_reconciliation`, per definition:
  - expected population (from `int_workflows`) = fact rows = eligible + Σ excluded by reason;
  - population = distinct workflows counted directly in staging (`assert_tat_reconciliation_balances`, error).

`h-analyze reconcile` prints both.

## Current values on the open demo (illustrative, 100-patient demo)

| Definition | Population | Eligible | Excluded (reason) | Median / P90 (min) |
|---|---|---|---|---|
| ED_ARRIVAL_TO_DEPARTURE | 222 | 222 | 0 | 350.5 / 943.2 |
| LAB_COLLECT_TO_FIRST_RESULT | 11,122 | 9,202 | 1,269 `point_of_care_like`, 651 `missing_end_timestamp` | 66 / 173 |
| … STAT | | 5,257 | | 59 / 119 |
| … ROUTINE | | 3,945 | | 79 / 293 |

*Derived from the MIMIC-IV-ED Demo and MIMIC-IV Clinical Database Demo (ODbL). These figures are not findings about BIDMC operations.*
