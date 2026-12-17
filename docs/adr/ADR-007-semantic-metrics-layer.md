# ADR-007: Governed semantic metrics layer (Phase 4)

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-17 |
| Amends | Master Blueprint §7 (metric layer) and §8 (API); builds on ADR-002, ADR-004 and ADR-006 |
| Numbering | The Phase 4 brief asked for `ADR-006-semantic-metrics-layer.md`. ADR-006 was already taken by the Phase 3 analytical model, so this decision is ADR-007. |

## Context

Phase 3 built a governed analytical model and a hand-written metric catalogue ([metrics.md](../metrics.md)). The dashboard and the future AI analyst need to **consume governed results, not reinvent metrics**: the same median must come out of every caller, with its n, definition, eligibility, target, tier and limitations, and nobody may be able to compute a statistic the model does not support (a calendar trend, a median of medians, a percentile across definitions).

That is what a semantic layer does: metrics, entities, dimensions, aggregations, filters, grain, eligibility and limitations declared once and compiled into queries. The question is which semantic layer.

## Options considered

1. **dbt Semantic Layer (dbt Cloud).** The hosted semantic layer APIs are a dbt Cloud service. That conflicts with the free, no-login public demo, adds a paid hosted dependency and an account to CI, and would put the open-demo pipeline's metric serving behind a service we do not control.
2. **MetricFlow as a local runtime** (open-source package). Not verified for this stack: dbt-core 1.12.8, dbt-duckdb 1.12.0, DuckDB 2.0 and Python 3.13 on Windows and Linux. Adopting it now would mean pinning around an unverified combination. Its generic metric types also do not express the project's analytical constraints directly: percentiles only from eligible detail rows of one TAT definition, per-group eligibility context, segment-aware demo targets, small-cell disclosure, tier labelling and a calendar ban enforced as an error.
3. **A lightweight governed registry and a controlled DuckDB query layer (chosen).** Semantic-layer concepts, implemented minimally: YAML specs, a validator, and one parameterized SQL compiler over the existing dbt facts.

## Decision

1. **No dbt Cloud Semantic Layer and no MetricFlow runtime are required.** Everything runs locally and in CI on DuckDB with no account, credentials or hosted service.
2. **The registry is the source of truth** (`analytics/metrics/`):
   - `metrics.yml`: sources (governed relations, grain, required parameter, detail flag, quality metrics), the closed set of metric types and aggregations, and each metric (type, source, aggregation, value field, eligibility scope, numerator, sample-size rule, unit, display minimum n, target comparability, required dimension, exclusions, limitations, disclosure class, public availability);
   - `dimensions.yml`: each dimension's columns per source, applicability (workflow types, excluded populations, definitions), lookup table or closed values, filterability, limitations;
   - `policy.yml`: tier labels, disclosure thresholds, target labels, the calendar rule, request limits;
   - `products.yml`: dashboard data products, visual shape rules and design tokens.
   Targets stay in `analytics/dbt/seeds/seed_tat_targets.csv`, which already drives the fact columns, and are read from the warehouse.
3. **Semantic concepts, small implementation.** Metric (key + spec), entity (the source fact and its grain), dimension (column + lookup + applicability), aggregation (closed set: count, count distinct, sum, mean, quantile, rate, ratio of sums), filter (allowed values only), grain (the source's), eligibility (the metric's scope conditions), limitation (text carried into every result). No expression language, no joins across facts, no custom SQL.
4. **Controlled query engine** (`src/h_analyze/analytics/engine.py`). Pipeline: parse the typed request → reject calendar concepts → validate metrics, parameter, dimensions and filter values → resolve the source and eligibility → compile one parameterized SELECT → execute on a read-only connection → apply targets and disclosure → structured result ([analytical-api-contract.md](../analytical-api-contract.md)). SQL text contains only registry identifiers (checked against an identifier pattern and the warehouse catalogue) and registry numeric constants; every caller value is a bound parameter that first matched an allowed value. There is no API that executes caller SQL.
5. **The percentile rule is structural.** Distribution metrics may only read sources marked `detail: true` (the five core facts); no metric may read a percentile-named column; a quantile is compiled as `quantile_cont` over the eligible rows of exactly one TAT definition for exactly the requested group and filters, and totals are recomputed from detail, never derived from groups. Tests compare every group's median and P90 with a recomputation from the detail rows.
6. **Docs are generated from the registry.** The metric and dimension catalogues in metrics.md and the chart-to-question matrix in dashboard-requirements.md are written by `h-analyze metrics docs`; a test fails when they drift. Calculations are described once.
7. **Disclosure and tier are part of the result**, not of the UI: every result carries its tier label and limitations; `audience: public` withholds patient-derived cells of 1–10 records and statistics below their display minimum n; credentialed results can never be served publicly or exported.
8. **Target status has one implementation** (`targets.py`), mirrored by the `target_status` column of `fct_turnaround_times`; a test checks they agree on every fixture row.
9. **The boundary is JSON.** The engine and the static export produce JSON-compatible objects that any front end (React, Power BI, Tableau) can read. No FastAPI service is built in this phase; an adapter can wrap `AnalyticsEngine.query` later.

## Consequences

- One implementation of every metric: the CLI, the products, the export and a future API or AI analyst all call the same engine.
- Adding a metric is a YAML change plus validation; adding a new aggregation type is a code change with tests, on purpose.
- The registry is project-specific and not portable to other BI tools as-is. The contract is documented, so a later migration is a mapping exercise.
- **MetricFlow may be evaluated later**, when its support for this dbt / DuckDB / Python combination is verified. The registry's concepts map onto semantic models, measures, dimensions and metrics; the percentile rule, disclosure policy and calendar ban would remain project code either way.
- Interactive filter combinations beyond the precomputed products need the live engine; the static recruiter snapshot covers the products only.
