# Analytical API contract (governed analytics layer, Phase 4)

This is the contract between the governed analytics layer and anything that consumes it: the future dashboard, the static recruiter snapshot, the CLI and a future AI analyst. It is JSON in, JSON out, and independent of any UI framework. The implementation is `h_analyze.analytics` ([ADR-007](adr/ADR-007-semantic-metrics-layer.md)); there is no HTTP server yet; a thin adapter can expose `AnalyticsEngine.query` later without changing this contract.

**The rule behind every field:** callers name governed things (metric keys, one TAT definition or pathway, dimension keys, allowed values). They never send SQL, table names, column names or expressions, and nothing they send reaches the database except as a bound parameter that first matched an allowed value.

---

## 1. Entry points

| Entry point | Use |
|---|---|
| `AnalyticsEngine(db_path).query(request) -> result` | Python: one governed request |
| `AnalyticsEngine.compile(request) -> CompiledQuery` | Developer inspection: the parameterized SQL and its bound values (never accepts SQL) |
| `run_product(engine, key, audience)` | One dashboard data product (all visuals of a page) |
| `evidence_from_result(result)` | Evidence objects for an AI analyst (§9) |
| `uv run h-analyze query ...` | CLI; `--request '<json>'` takes this contract's request verbatim; `--json` prints the result |
| `uv run h-analyze export-dashboard` | Public static snapshot (§10) |

## 2. Request

```json
{
  "metrics": ["tat_median_minutes", "tat_p90_minutes", "tat_eligible_volume"],
  "tat_definition": "LAB_COLLECT_TO_FIRST_RESULT",
  "dimensions": ["lab_priority"],
  "filters": {"care_unit": ["UNATTRIBUTED"], "shift": ["NIGHT"]},
  "compare_to_target": true,
  "order_by": {"by": "tat_median_minutes", "direction": "desc"},
  "limit": 20,
  "audience": "internal"
}
```

| Field | Type | Rules |
|---|---|---|
| `metrics` | list of metric keys | 1–8 keys, all from the **same source** (`incompatible_metrics` otherwise). `metric` (one key) is accepted instead. |
| `metric` | metric key | Shorthand for a one-metric `metrics`. |
| `tat_definition` | TAT definition code | **Required** for TAT metrics (`fct_turnaround_times`, funnel); exactly one per request; must be an active definition of the build. Not accepted for other sources. |
| `pathway` | pathway code | **Required** for stage metrics (`fct_workflow_stage_durations`). Not accepted for other sources. |
| `dimensions` | list of dimension keys | 0–2. Each must apply to the metric's source, workflow type and definition (§4). |
| `filters` | `{dimension: [values]}` | Each value must be an allowed value of that dimension (strings or integers; up to 50 per filter). Values of one filter are OR-ed; filters are AND-ed. |
| `compare_to_target` | boolean | Adds target status to target-comparable TAT statistics (§6). |
| `order_by` | `{by, direction}` | `by` is a requested metric or dimension; `direction` is `asc` or `desc` (default `desc`). Default order: dimension sort order. |
| `limit` | integer | 1–1000 rows (default 1000); `truncated` says whether rows were cut. |
| `audience` | `internal` \| `public` | `public` applies the disclosure policy (§7). Exports always use `public`. |

**Prohibited:** any other field (`unknown_parameter`); SQL text, table or column names, expressions or functions in any field; calendar concepts anywhere (§5); patient, stay, specimen or result identifiers as dimensions or filters (no such dimension exists).

## 3. Metrics

The governed metric keys are the catalogue in [metrics.md §4](metrics.md), generated from [`analytics/metrics/metrics.yml`](../analytics/metrics/metrics.yml); `uv run h-analyze metrics list` prints them.

| Source (`relation`) | Parameter | Metric keys |
|---|---|---|
| `main_core.fct_turnaround_times` | `tat_definition` | `tat_population_volume`, `tat_eligible_volume`, `tat_excluded_volume`, `tat_exclusion_rate`, `tat_flagged_volume`, `tat_review_flag_rate`, `tat_zero_duration_flag_rate`, `tat_review_threshold_flag_rate`, `tat_median_minutes`, `tat_p90_minutes`, `tat_p10_minutes`, `tat_p25_minutes`, `tat_p75_minutes`, `tat_mean_minutes`, `tat_total_minutes`, `tat_within_target_rate` |
| `main_core.fct_workflow_stage_durations` | `pathway` | `stage_mean_minutes`, `stage_total_minutes`, `stage_share_of_path_time` (these three need the `workflow_stage` dimension), `complete_path_volume` |
| `main_core.fct_ed_visits` | – | `ed_visit_volume`, `ed_admitted_share`, `ed_first_lab_coverage_rate`, `ed_pyxis_chart_coverage_rate` |
| `main_core.fct_lab_specimens` | – | `lab_specimen_volume`, `lab_result_completeness_rate`, `lab_point_of_care_like_share`, `lab_care_unit_attribution_rate`, `lab_ed_attribution_rate` |
| `main_core.fct_lab_results` | – | `lab_result_volume` |
| `main_ops.ops_tat_population_funnel` | `tat_definition` | `funnel_row_count` (needs `funnel_step`) |
| `main_ops.ops_data_quality_flags` | – | `dq_flagged_rows`, `dq_base_rows`, `dq_flagged_rate` |
| `main_ops.ops_source_reconciliation` | – | `pipeline_raw_rows`, `pipeline_staged_rows`, `pipeline_rows_lost` |
| `main_ops.mart_pipeline_status` | – | `pipeline_relation_rows`, `pipeline_input_rows`, `pipeline_eligible_rows`, `pipeline_excluded_rows`, `pipeline_tests_passed`, `pipeline_tests_warned`, `pipeline_tests_failed` |

Distribution metrics (median, percentiles, mean) only read the detail facts and are computed per requested group at query time. No result is ever produced by averaging, summing or re-medianing stored statistics.

## 4. Dimensions and filters

Dimension keys, their sources and their allowed values are listed in [metrics.md §3](metrics.md) (generated from [`dimensions.yml`](../analytics/metrics/dimensions.yml)). Applicability:

- the metric's source must have the dimension's column;
- the TAT definition's (or pathway's, or source's) workflow type must be one the dimension serves: `acuity`, `arrival_mode`, `disposition` are ED; `lab_priority`, `lab_category`, `care_unit`, `ed_attribution`, `care_unit_attribution` are lab; `lab_test` is result-level only;
- `disposition` is not offered for the admitted population; `result_completeness` only for `LAB_COLLECT_TO_FIRST_RESULT` among TAT definitions;
- `duration_bin` (histogram bands) can be grouped by but not filtered on, and keeps eligible rows only.

Allowed filter values come from the governed dimension tables (`dim_*`), from a closed list in the registry, or from the distinct values of the source column. `care_unit` takes `care_unit_key` values (or `UNATTRIBUTED`, `AMBIGUOUS`, `UNNAMED`); `hour_of_day` takes 0–23 as integer or string.

Examples of rejected pairings: `lab_priority` on ED length of stay; `disposition` on any lab definition; `acuity` on `lab_specimen_volume`; a care-unit key that does not exist.

## 5. Calendar concepts are rejected

Patient dates are shifted per patient (ADR-002). Any request field, metric name, dimension, filter or `order_by` naming a calendar concept (date, day, weekday, weekend, week, month, quarter, year, season, holiday, period, previous or prior period, year-over-year, trend, date range, from/to date...) is rejected **before anything else is validated**:

```json
{"error": {"code": "calendar_analysis_unavailable",
           "message": "Calendar trend analysis is unavailable for this dataset because patient dates are shifted. Use hour of day, shift, acuity, priority, care unit or other supported dimensions.",
           "details": {"requested": "month", "reason": "patient dates are shifted per patient (ADR-002)",
                       "supported_alternatives": ["hour_of_day", "shift", "day_part", "acuity", "lab_priority", "care_unit", "lab_category", "arrival_mode"]}}}
```

Governed keys are never mistaken for calendar terms (`hour_of_day` and `day_part` are valid dimensions).

## 6. Targets

Targets are machine-readable in `analytics/dbt/seeds/seed_tat_targets.csv`: `target_code`, TAT definition, segment (`all`, or `lab_priority` / `acuity` with a value), `threshold_minutes`, comparator (`lte`), unit, `target_type` (`demo_target` today; `cited_standard` for a future cited benchmark), `source_citation` (provenance), applicability, context and the approaching band (`amber_from_pct_of_threshold`, 90).

With `compare_to_target: true`, each target-comparable statistic in each row gets:

```json
{"target_code": "DEMO_LAB_FIRST_STAT", "threshold": 60.0, "approaching_from": 54.0, "target_type": "demo_target",
 "status": "approaching_target", "status_label": "Approaching target", "gap": -1.0}
```

- One status rule for rows and aggregates: `within_target` if value ≤ threshold × band; `approaching_target` if ≤ threshold; `outside_target` above; `no_target` when none applies.
- Segment resolution: a row grouped by (or filtered to exactly one value of) the target's segment dimension uses the segment target; otherwise the definition-wide target; otherwise `no_target`. Lab first-result targets are per priority, so an unsegmented lab median has `no_target`.
- The result's top-level `target` block lists every target of the definition with provenance and type label ("Illustrative target (not a clinical standard)").

## 7. Disclosure and data tiers

| Tier (`data_tier.code`) | Label | Public export |
|---|---|---|
| `open_demo` | MIMIC-IV Open Sample · Public Analytics | allowed |
| `synthetic_fixture` | Synthetic test fixture · not real data | allowed (tests) |
| `credentialed_full` | Credentialed MIMIC-IV · local analysis only | **never** (`not_public`) |

Every value cell has a `status`:

| `status` | Meaning | Audience |
|---|---|---|
| `ok` | value shown | both |
| `below_display_min_n` | value shown, flagged unstable (median / mean n < 10, P90 n < 30) | internal |
| `withheld_below_display_min_n` | value withheld (same rule) | public |
| `suppressed` | withheld: exactly `{"value": null, "n": null, "status": "suppressed", "display": "Suppressed"}` | public, patient-derived metrics |
| `no_data` | no eligible rows in the group | both |

**Public disclosure control** ([ADR-008](adr/ADR-008-public-disclosure-control.md)):

- *Primary suppression.* A patient-derived cell whose count n, or rate numerator, is 1–10 is withheld.
- *Complementary suppression.* Further cells are withheld until no withheld count can be derived from any linear combination of published numbers: subtraction from a total, from another view of the same records, or from a filtered slice. The check is exact. Each published count is mapped to its set of workflow entities, and the withheld sets are tested against the row space of the shown sets. It runs over everything published together: one public query, one product, or the whole dashboard snapshot.
- *One form.* Primary and complementary withheld cells look identical and carry no number, bound or numerator. No evidence object is produced for them.
- *Ranking.* In a public result ordered by a metric, rows without a value (withheld or `no_data`) follow the ranked rows in category order. Truncation (`limit`) applies after that, so no withheld row takes a rank position.
- *Accounting exception.* Whole-definition exclusion accounting is shown exactly and marked `"disclosure": "accounting"`. This covers `tat_population_volume`, `tat_eligible_volume`, `tat_excluded_volume`, `tat_exclusion_rate` and `funnel_row_count`, with no filter and grouped only by `exclusion_reason` / `funnel_step`. Any filter or patient-attribute grouping removes the exception.
- Pipeline metadata metrics (row counts of relations, test counts) are not patient-derived and are not suppressed.
- Internal results are unchanged by all of this.

The threshold is an H-Analyze policy ([data-policy.md](data-policy.md)), not a data-use-agreement clause.

## 8. Result

```json
{
  "query_id": "q_74683bef74164a58",
  "request": {"metrics": ["tat_median_minutes"], "tat_definition": "LAB_COLLECT_TO_FIRST_RESULT", "dimensions": ["lab_priority"], "compare_to_target": true, "audience": "internal"},
  "metrics": [{"key": "tat_median_minutes", "display_name": "Median TAT", "type": "distribution", "unit": "minutes",
               "aggregation": "quantile", "quantile": 0.5, "min_n_display": 10, "description": "...", "exclusions": "..."}],
  "definition": {"kind": "tat_definition", "code": "LAB_COLLECT_TO_FIRST_RESULT", "display_name": "...",
                 "population_code": "ALL_LAB_SPECIMENS", "start_event": "...", "end_event": "...", "support_status": "direct", "known_limitation": "..."},
  "dimensions": [{"key": "lab_priority", "label": "Lab priority"}],
  "filters_applied": [{"dimension": "shift", "label": "Shift", "values": [{"value": "NIGHT", "label": "Night"}]}],
  "sample_size": {"tat_median_minutes": {"n": 9202, "display": "9,202"}},
  "rows": [{"dimensions": {"lab_priority": {"value": "STAT", "label": "STAT"}},
            "values": {"tat_median_minutes": {"value": 59.0, "n": 5257, "status": "ok", "display": "59.0 min"}},
            "quality": {"tat_population_volume": {"...": "..."}, "tat_eligible_volume": {"...": "..."}},
            "target": {"tat_median_minutes": {"target_code": "DEMO_LAB_FIRST_STAT", "status": "approaching_target", "...": "..."}}}],
  "totals": {"values": {"...": "..."}},
  "truncated": false,
  "target": {"targets": [{"target_code": "DEMO_LAB_FIRST_STAT", "threshold": 60.0, "provenance": "demo_target", "...": "..."}], "rule": "..."},
  "data_tier": {"code": "open_demo", "label": "MIMIC-IV Open Sample · Public Analytics", "scope_note": "..."},
  "limitations": [{"source": "data_tier", "text": "..."}, {"source": "metric:tat_median_minutes", "text": "Non-additive. ..."}],
  "quality_context": {"available": true, "population": {}, "eligible": {}, "excluded": {}, "exclusion_rate": {},
                      "flagged_eligible": {}, "exclusion_reasons": [{"reason": "point_of_care_like", "value": 1269}],
                      "quality_flags": [{"reason": "zero_duration", "flagged": {}, "base": {}}], "scope_note": "..."},
  "interpretation": {"metric_types": {"distribution": "..."}, "allowed": ["..."], "not_allowed": ["..."]},
  "audience": "internal",
  "generated_from": {"dbt_invocation_id": "...", "pipeline_run_completed_at": "...", "datasets": [{"dataset": "mimic_iv_ed_demo", "version": "2.2"}]}
}
```

| Field | Meaning |
|---|---|
| `query_id` | Deterministic id of (canonical request, tier, dbt invocation). Cite it to reproduce a number. |
| `rows[].values` | One cell per metric: `value`, `n` (sample size), `status`, `display`. |
| `rows[].quality` | Per-group population / eligible / excluded / exclusion rate / flagged, from the source's registered quality metrics; omitted for groupings where it is meaningless (target status, exclusion reason, duration band). |
| `totals` | The same metrics over all groups (same filters), **recomputed from detail rows**, not summed from the groups. `null` for metrics only meaningful per stage or funnel step. |
| `sample_size` | n of each metric over all groups. |
| `quality_context` | For TAT metrics, internal: population, eligible, excluded, exclusion rate, flagged-but-kept rows and exclusion reasons for this definition and filters, plus the definition's kept quality flags. Public: the same block for the **whole definition** only (`"scope": "whole_definition"`, no per-filter breakdown, no quality flags), so a filtered view never publishes a small filtered exclusion count. For other sources: `{"available": false}`. |
| `limitations` | Tier scope note, the definition's known limitation, each metric's and dimension's limitations, and the disclosure limitation for public results. |
| `interpretation` | What may and may not be concluded from the result. |

## 9. Evidence objects (consumed by Ask H-Analyze; no LLM is implemented)

`evidence_from_result(result, include_totals=False)` turns each displayable cell into the object below. It adds `display` (the published display text), `dimension_values` (group codes), `scope` (`row`, or `total` for the totals row when `include_totals` is set) and `disclosure` (only for whole-definition accounting cells):

```json
{"finding": "Median TAT (Lab collection to first result available) for lab priority STAT is 59.0 min (n = 5,257); approaching target against DEMO_LAB_FIRST_STAT (60 min, demo_target).",
 "metric": "tat_median_minutes", "value": 59.0, "unit": "minutes",
 "comparison": {"target_code": "DEMO_LAB_FIRST_STAT", "status": "approaching_target", "gap": -1.0, "...": "..."},
 "dimensions": {"lab_priority": "STAT"}, "filters": {}, "sample_size": 5257, "stability": "ok",
 "quality_context": {"population": "11,122", "eligible": "9,202", "excluded": "1,920", "exclusion_rate": "17.3%", "flagged_eligible": "12"},
 "limitations": ["..."], "data_tier": "MIMIC-IV Open Sample · Public Analytics", "source_query_id": "q_74683bef74164a58"}
```

Withheld and missing cells produce no evidence. `unavailable_cells(result)` lists them as `{metric, dimensions, dimension_values, status, display}`, with labels and public status only and no value, n or rank, so a caller can say "ESI 4 is withheld".

**Ask H-Analyze** ([ADR-010](adr/ADR-010-ask-h-analyze.md), [ask-h-analyze.md](ask-h-analyze.md)) states only findings that are evidence objects, citing `source_query_id`. It maps each question to a registered intent (`analytics/ask/`), validated against this registry. Each intent names one published dashboard visual, its permitted metrics, TAT definitions, grouping dimension and page filters; no request is built from free text, and no SQL is generated. Credentialed results are never sent to an external LLM service.

## 10. Public snapshot

`uv run h-analyze export-dashboard [--target demo] [--out generated/dashboard]` writes `manifest.json` (format, tier, pipeline run, disclosure rule, SHA-256 of every file, `contains_row_level_data: false`), `registry.json` (public metric and dimension metadata, targets, tier labels, design tokens, visual rules) and `products/<page>.json` (each visual's governed result with `audience: public`). It also writes the filter slices, `ask/registry.json` (the validated Ask H-Analyze intent registry, the evidence-file index and each page's filters) and `ask/evidence/<product>/<visual>.json`. The evidence files hold the evidence objects and unavailable cells of the base result and of the page-filter slices that intents use, taken from the protected results after disclosure control, with result-level context (tier, quality context, limitations) stored once per result. `h-analyze scan-public` fails if any evidence object does not match a shown published cell (query id, grouping, metric, value, n). The export refuses non-public tiers and any document containing row-level identifier fields. The output is gitignored and not committed.

## 11. Errors

Every rejection is `{"error": {"code", "message", "details"}}`; the CLI exits with status 2.

| Code | When |
|---|---|
| `invalid_request` | Not an object; empty or duplicate metrics; wrong types; unknown audience |
| `unknown_parameter` | A field outside §2, or a parameter the source does not take |
| `calendar_analysis_unavailable` | Any calendar concept (§5) |
| `unknown_metric` | Metric key not in the registry |
| `incompatible_metrics` | Metrics from different sources |
| `too_many_metrics` | More than 8 metrics |
| `missing_parameter` | TAT or stage metric without `tat_definition` / `pathway` |
| `unknown_tat_definition` | Not an active TAT definition of this build |
| `unknown_pathway` | Not a governed pathway |
| `unknown_dimension` | Dimension key not in the registry |
| `invalid_dimension_for_metric` | Dimension (grouping or filter) does not apply (§4) |
| `too_many_dimensions` | More than 2 grouping dimensions |
| `missing_required_dimension` | Stage or funnel metric without its required dimension |
| `invalid_filter` | Malformed filter, empty values, too many values, or a non-filterable dimension |
| `invalid_filter_value` | A value that is not an allowed value of the dimension |
| `invalid_order` | `order_by` not a requested metric or dimension, or a bad direction |
| `invalid_limit` | `limit` not an integer in 1–1000 |
| `target_not_available` | `compare_to_target` on a non-TAT request |
| `not_public` | A non-public metric or tier requested with `audience: public` or exported, or a public-safety scan finding |
| `disclosure_audit_failed` | A public output could not be made safe by complementary suppression (nothing is published) |
| `warehouse_unavailable` | The target's warehouse has not been built, or mixes tiers |

## 12. Examples (CLI, open demo)

```bash
# Median and P90 first result by priority, against the illustrative targets
uv run h-analyze query --metric tat_median_minutes --metric tat_p90_minutes \
    --tat-definition LAB_COLLECT_TO_FIRST_RESULT --by lab_priority --compare-to-target
# P90 ED length of stay by acuity
uv run h-analyze query --metric tat_p90_minutes --tat-definition ED_ARRIVAL_TO_DEPARTURE --by acuity
# Target compliance by priority
uv run h-analyze query --metric tat_within_target_rate --tat-definition LAB_COLLECT_TO_FIRST_RESULT --by lab_priority
# Care-unit comparison, public disclosure rules, slowest first
uv run h-analyze query --metric tat_median_minutes --metric tat_eligible_volume \
    --tat-definition LAB_COLLECT_TO_FIRST_RESULT --by care_unit --order-by tat_median_minutes:desc --limit 15 --public
# Rejected: calendar filter (exit status 2)
uv run h-analyze query --metric tat_median_minutes --tat-definition ED_ARRIVAL_TO_DEPARTURE --filter month=2150-03
# The full contract as JSON, or evidence objects
uv run h-analyze query --request '{"metrics":["tat_median_minutes"],"tat_definition":"ED_ARRIVAL_TO_DEPARTURE"}' --json
```
