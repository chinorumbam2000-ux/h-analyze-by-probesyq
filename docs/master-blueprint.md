# H-Analyze by ProbeSyQ — Master Blueprint

**Healthcare Analytics Engineering & Decision Intelligence**

| | |
|---|---|
| Document | Master Blueprint, v0.2 |
| Status | Phase 4 (governed analytics layer) complete. Dataset selected in Phase 1 ([dataset-selection.md](dataset-selection.md)). Amended by ADR-001 to ADR-007. |
| Date | 2026-12-17 |
| Flagship use case | Healthcare Turnaround-Time (TAT) Analytics |

> **How to use this document:** each numbered section is the source for one area of the build. Decisions that are still open are marked **OPEN**. Assumptions are marked **ASSUMPTION** and must be checked against the chosen dataset. When something changes, record the decision in an ADR (`docs/adr/`) and update this file.

> **Amendments in force (Phase 8).** Where this blueprint conflicts with the ADRs below or with the verified findings in [dataset-selection.md](dataset-selection.md), those take precedence. The original v0.1 text is kept below and in git history; sections are not rewritten until the phase that builds them.
>
> | Blueprint section | Amended by | Change |
> |---|---|---|
> | §14 Dataset strategy | [ADR-001](adr/ADR-001-dataset-strategy.md) | Open MIMIC demos for the public build; credentialed MIMIC-IV-ED v2.2 + MIMIC-IV v3.1 for local-only analysis; one transformation architecture for both |
> | §5 conventions (UTC/local timestamps), §6.2 `dim_date`, §7 M11/M12, §9 trends, day-of-week heatmaps, comparison periods | [ADR-002](adr/ADR-002-time-and-calendar-semantics.md) | No calendar, weekday, month or previous-period analysis on MIMIC. Hour of day and segment comparisons instead; era comparisons on full data only |
> | §4 workflow stages, §2 lab/clinical-informatics value, §6.2 `dim_department` / `dim_encounter_type` | [ADR-003](adr/ADR-003-supported-workflow-stages.md) | Lab: collection → result available only (no order, receipt, analysis, verification or interface stages). ED: arrival → departure, plus the admission-time proxy |
> | §11.5 privacy, §19 data leakage | [ADR-004](adr/ADR-004-data-handling-and-public-demo-policy.md) | Data handling, disclosure control and the AI data rule |
> | §5 repository structure, §13 tooling | [ADR-005](adr/ADR-005-analytics-toolchain.md), [architecture.md](architecture.md) | dbt Core 1.12 + dbt-duckdb; `analytics/dbt/` and `src/h_analyze/` layout |
> | §6 dimensional model, §7 metric layer, §9 visual design | [ADR-006](adr/ADR-006-analytical-model.md), [metrics.md](metrics.md), [dashboard-requirements.md](dashboard-requirements.md) | One interval engine; populations; partial-results rule; dimensions and facts as built; stages decompose by means only; demo targets; `dim_era` deferred |
> | §7 metric layer, §8 API, §9 visual design | [ADR-007](adr/ADR-007-semantic-metrics-layer.md), [analytical-api-contract.md](analytical-api-contract.md), [dashboard-requirements.md](dashboard-requirements.md) | Governed registry + controlled DuckDB query engine instead of a hosted semantic layer; JSON contract; dashboard data products; public static snapshot with small-cell control |
> | §11.5 privacy (public outputs) | [ADR-008](adr/ADR-008-public-disclosure-control.md) | Complementary suppression with an exact audit; one withheld form; whole-definition accounting exception |
> | §8 API, §15 public demo, §17 hosting (static site) | [ADR-009](adr/ADR-009-static-dashboard-delivery.md) | React + ECharts dashboard on a build-time static snapshot, deployed to GitHub Pages after CI; no backend yet; no fallback snapshot |
> | §15 Portfolio value | §15.1 below | Permanent no-login recruiter demo requirement |
> | §11 AI Analytics (incl. LLM provider), §10 (FastAPI AI endpoints) | [ADR-010](adr/ADR-010-ask-h-analyze.md), [ask-h-analyze.md](ask-h-analyze.md) | Ask H-Analyze is a deterministic, registry-driven semantic question layer in the browser over the published governed results: no LLM, no text-to-SQL, no server, no key. A constrained LLM remains a documented future option behind a server |
> | §10 (users' own data), §11 | [ADR-011](adr/ADR-011-local-healthcare-data-workspace.md), [workspace.md](workspace.md) | Healthcare Data Workspace: visitors analyse their own laboratory or ED file locally in the browser (DuckDB-Wasm), with semantic mapping, quality accounting, a workspace metric registry and Ask H-Analyze "My data"; no upload, no backend, no external model |
> | §7 metric layer, §9 visual design, §11, §18 testing | [ADR-012](adr/ADR-012-analytical-assurance-and-interpretation.md), [assurance.md](assurance.md), [interpretation.md](interpretation.md) | Analytical assurance: a versioned statistical contract, an independent reference implementation, golden files and seeded differential tests across both engines, published as a build artifact. Governed executive interpretation: rule-based, evidence-traced statements and a workspace Executive Summary; no language model |

---

## 1. Product Definition

**Name:** H-Analyze by ProbeSyQ
**Subtitle:** Healthcare Analytics Engineering & Decision Intelligence

**Positioning statement:**
> H-Analyze by ProbeSyQ is a healthcare analytics engineering and decision-intelligence platform. It turns clinical and operational data into tested analytical models, governed metrics, interactive dashboards and evidence-grounded insights.

**Purpose:** show, end to end, how healthcare operational data becomes trustworthy decisions: modeled, tested, defined once, visualized well and explained without overclaiming.

**Scope: healthcare only.** Every source, model, metric and AI behaviour is designed for healthcare workflows: laboratory, emergency department, inpatient flow and similar clinical operations. Non-healthcare data is out of scope by design, including in future user uploads (§12).

**Primary problem it solves:** healthcare organizations know *that* turnaround times are long but rarely know *where* in the workflow the time goes, *who* is affected, *when* it happens, or whether the numbers can be trusted. TAT is often calculated differently in every report. H-Analyze provides:
1. one modeled, tested event timeline per workflow;
2. one governed definition of each TAT metric;
3. stage-level bottleneck decomposition;
4. narrative findings that cite their evidence and state their limits.

**What makes it different from a dashboard:**

| A typical dashboard | H-Analyze |
|---|---|
| CSV → charts | Source → raw → staging → intermediate → dimensional model → marts → semantic layer → dashboard |
| Metric logic hidden inside chart formulas | Metrics defined once in version-controlled YAML and reused everywhere |
| No visible testing | dbt tests, unit tests and Python quality checks, with results shown in the product |
| Shows *what* | Shows *what*, *where in the workflow*, *for whom*, *when*, and *how confident* |
| No provenance | Lineage, row reconciliation, exclusion reasons and refresh status are visible |
| AI summaries (if any) can invent causes | AI may only answer with governed metrics and approved methods, and must state limitations |

**What it does not do:**
- It is not clinical decision support. It makes no diagnosis, treatment or patient-level clinical recommendation.
- It does not process PHI. Only public, de-identified or synthetic data is used.
- It does not claim HIPAA compliance and is not a production system for regulated use.
- It does not connect to EHRs or LIS systems in real time. Data arrives in batches.
- It is not a causal-inference engine. It reports associations and decompositions, not proven causes.
- It is not a generic BI tool and does not accept non-healthcare data.
- It is not a staffing, scheduling or capacity-planning system. Those may become future *data inputs*, but they are not features.

---

## 2. Primary Users

| User | Need | Value H-Analyze provides |
|---|---|---|
| **Analytics Engineer** | Reliable, testable, documented models | A reference dbt project: layered models, documented grain, tests, lineage, CI, and a semantic layer to extend |
| **Healthcare Data Analyst** | Trusted numbers fast, without re-deriving logic | Governed metrics, a filterable dashboard, and drill-down to case level |
| **Clinical Informatics Analyst** | Understand where workflow steps and system handoffs add delay | Stage-by-stage timelines, including interface and result-availability steps |
| **Laboratory Informatics Analyst** | Lab TAT by test, priority, stage and shift | Lab TAT definitions (order→verify, collect→verify, etc.), test and priority breakdowns, interface-delay visibility |
| **Operational / QI leader** | Know where to intervene and track improvement | Target compliance, bottleneck ranking, period-over-period change with decomposition, evidence-backed findings |
| **Department manager** | Know how their unit compares, and when it struggles | Department scorecards, hour/day patterns, delayed-case lists, and plain-language findings with stated limits |

---

## 3. Core Platform Workflow

```mermaid
flowchart LR
  A[Healthcare source data] --> B[Ingestion]
  B --> C[(RAW layer)]
  C --> D[Validation & profiling]
  D --> E[dbt staging]
  E --> F[dbt intermediate]
  F --> G[Dimensional model<br/>dims + facts]
  G --> H[Analytical marts]
  G --> I[Semantic layer<br/>governed metrics]
  H --> I
  I --> J[Dashboard]
  I --> K[AI analytical assistant]
  K --> L[Evidence-backed findings]
  D -. results .-> M[Pipeline & DQ view]
  G -. dbt run_results / manifest .-> M
```

| Layer | What happens | Output / artifact |
|---|---|---|
| **Source data** | Public healthcare dataset(s) with documented provenance and license | Files, plus `docs/datasets/<source>.md` (provenance record) |
| **Ingestion** | Python downloads or reads the files, records a checksum, adds load metadata (`_source_file`, `_ingested_at`, `_batch_id`) and loads them unchanged | `raw.*` tables in DuckDB |
| **RAW layer** | Immutable copy of the source. No business logic. | `raw.<source>__<entity>` |
| **Validation / profiling** | Python profiling (row counts, types, null rates, ranges, duplicates) plus dbt source tests and freshness | `dq.profile_results`, dbt test results |
| **Staging (dbt)** | One model per source table: rename, cast, standardize timezone, map codes, deduplicate exact duplicates. Source-aligned, 1:1. | `stg_<source>__<entity>` |
| **Intermediate (dbt)** | Source-agnostic logic: canonical event model, workflow timelines, stage durations, eligibility and outlier flags | `int_*` |
| **Dimensional model** | Conformed dimensions and facts with documented grain and keys | `dim_*`, `fct_*` |
| **Analytical marts** | Pre-aggregated, use-case-specific tables at declared grains for serving and export | `mart_*` |
| **Semantic layer** | One YAML definition per metric: measure, aggregation, filters, eligibility. Dashboards and AI query metrics, not raw tables. | `semantic/*.yml` plus the metric API |
| **Dashboard** | React UI with executive, operational, pipeline and AI views | Web app |
| **AI analytics** | Turns a question into governed metric queries and approved methods, then writes a narrative from validated results | Structured findings with evidence and limitations |
| **Evidence-backed findings** | Every claim links to the query, numbers, sample size and caveats behind it | Finding cards and an audit log |

---

## 4. Flagship Use Case: Healthcare Turnaround-Time Analytics

**Goal:** measure end-to-end and stage-level delay in healthcare workflows, find bottlenecks, track target compliance and explain changes over time.

**Design principle:** lab and ED workflows are both handled by one **canonical workflow-event model**. Each source maps its own event codes to canonical events through a seed file. Stages are defined as *(start event → end event)* pairs in a second seed file. A new workflow type means new seed rows and a new staging model, not new fact logic.

**ASSUMPTION:** the first build may have only one of these workflows. MVP 1 needs only one, chosen according to the dataset (§14).

### 4.1 Laboratory workflow

| # | Canonical event | Meaning |
|---|---|---|
| 1 | `LAB_ORDERED` | Test ordered by a clinician |
| 2 | `LAB_COLLECTED` | Specimen collected |
| 3 | `LAB_RECEIVED` | Specimen received or accessioned in the lab |
| 4 | `LAB_TESTING_STARTED` | Analysis started (often missing in source data) |
| 5 | `LAB_RESULTED` | Result produced (instrument or preliminary) |
| 6 | `LAB_VERIFIED` | Result verified or released by the lab |
| 7 | `LAB_TRANSMITTED` | Result sent over the interface (e.g. HL7 ORU) |
| 8 | `LAB_AVAILABLE` | Result viewable downstream (EHR) |

**Stages:** Order→Collect · Collect→Receive (transport) · Receive→Result (analytic) · Result→Verify (review) · Verify→Transmit (interface) · Transmit→Available (downstream)

**TAT definitions:** `LAB_ORDER_TO_VERIFY`, `LAB_COLLECT_TO_VERIFY`, `LAB_RECEIVE_TO_VERIFY` (in-lab), `LAB_VERIFY_TO_AVAILABLE` (interface/downstream). Breakdowns by test, test category and priority (STAT/routine).

### 4.2 Hospital / ED workflow

| # | Canonical event | Meaning |
|---|---|---|
| 1 | `ED_ARRIVED` | Patient arrival or registration |
| 2 | `ED_TRIAGED` | Triage completed |
| 3 | `ED_PROVIDER_SEEN` | First provider assessment |
| 4 | `ED_DIAG_ORDERED` / `ED_DIAG_RESULTED` | Diagnostic testing (runs in parallel, not sequential) |
| 5 | `ED_DISPOSITION` | Disposition decided (admit, discharge, transfer) |
| 6 | `ED_DEPARTED` | Patient left the ED (discharged or physically admitted) |

**Core sequential stages:** Arrival→Triage · Triage→Provider · Provider→Disposition · Disposition→Departure (boarding, for admits)
**Parallel stage:** Diagnostic order→result. This is reported separately and is never added into the sequential total.

**TAT definitions:** `ED_ARRIVAL_TO_PROVIDER` (door-to-provider), `ED_ARRIVAL_TO_DEPARTURE` (length of stay), `ED_DISPOSITION_TO_DEPARTURE` (boarding). Breakdowns by acuity (e.g. ESI), arrival mode, disposition and encounter type.

---

## 5. Analytics Engineering Requirements

Each requirement must be **visible** in the repository or the product.

| Requirement | How it is demonstrated |
|---|---|
| SQL | All transformations are in dbt SQL: CTE style, linted with SQLFluff |
| dbt | `dbt-core` + `dbt-duckdb`. Sources, models, seeds, macros, tests, unit tests, docs, exposures |
| Dimensional modeling | Conformed dimensions, facts with surrogate keys, a star schema diagram in the docs |
| Fact and dimension tables | `fct_*` and `dim_*` in `marts/core` |
| Staging / intermediate / mart layers | Folder structure, naming conventions, `+materialized` set per layer |
| Documented grain | Every fact and mart has `meta.grain` in YAML plus a uniqueness test that enforces it |
| Keys and relationships | Surrogate keys (`dbt_utils.generate_surrogate_key`), `relationships` tests, ERD in docs |
| Governed metrics | `semantic/` YAML is the single source of truth. Metric catalog page generated from it. |
| Data quality tests | Generic, singular, unit and threshold-based tests, plus Python checks (§8) |
| Lineage | dbt docs site published, lineage summary in the Pipeline view, exposures for dashboard and AI |
| Reproducible transformations | Pinned dependencies (`uv.lock`, `packages.yml`), checksummed source files, `make build` rebuilds from nothing |
| Git | Trunk-based workflow with short-lived branches, conventional commits, PR template |
| CI/CD | GitHub Actions: lint → dbt build on fixture data → pytest → frontend type-check/build → docs deploy |
| Analytical documentation | Model and column descriptions, metric catalog, data dictionary, dataset decision record, ADRs, analysis notes |

**Conventions**
- Model names: `stg_<source>__<entity>`, `int_<domain>__<verb/description>`, `dim_<entity>`, `fct_<process>`, `mart_<subject>`.
- Timestamps are stored in UTC (`*_ts_utc`) plus local time (`*_ts_local`) using the source's declared timezone. Durations are computed from UTC epoch values to avoid daylight-saving errors.
- Durations are in **minutes** (decimal).
- A missing event gives a **NULL** stage duration, never zero.
- Every exclusion has an `exclusion_reason`. Rows are flagged, never silently dropped.

### Proposed repository structure

```
h-analyze/
├── ingestion/            # Python: fetch, checksum, load raw; source manifests
├── quality/              # Python: profiling, drift, anomaly checks → dq.* tables
├── dbt/
│   ├── models/
│   │   ├── staging/<source>/
│   │   ├── intermediate/
│   │   └── marts/{core,analytics,ops}/
│   ├── seeds/            # event maps, stage defs, TAT defs, targets, shifts
│   ├── semantic/         # semantic models + metrics (single source of truth)
│   ├── tests/            # singular tests
│   ├── macros/
│   └── analyses/
├── api/                  # FastAPI: metric API, pipeline API, AI orchestration
├── web/                  # React + TypeScript dashboard
├── docs/                 # blueprint, ADRs, dataset records, metric catalog, data dictionary
├── data/                 # gitignored; data/fixtures/ = small committed test data
└── .github/workflows/
```

---

## 6. Data Model

### 6.1 Layers

**RAW** (whatever the source provides; examples):
`raw.<src>__encounters`, `raw.<src>__lab_orders`, `raw.<src>__lab_events`, `raw.<src>__results`

**STAGING** (1:1 with raw, cleaned): `stg_<src>__encounters`, `stg_<src>__lab_orders`, `stg_<src>__lab_events`, `stg_<src>__results`

**SEEDS** (version-controlled configuration; this is where most of the governance lives)

| Seed | Grain | Purpose |
|---|---|---|
| `seed_event_type_map` | source × source_event_code | Maps source codes to canonical events |
| `seed_workflow_stages` | workflow_type × stage_code | Stage = start_event → end_event, order, `is_core_sequential` |
| `seed_tat_definitions` | tat_definition_code | Start/end event per TAT definition, workflow type, description |
| `seed_tat_targets` | tat_definition × priority (× department, optional) | Target minutes, goal %, **source of the target** (cited, or labelled "demo") |
| `seed_shifts` | shift_code | Start/end hour (**ASSUMPTION:** Day 07–15, Evening 15–23, Night 23–07; configurable) |
| `seed_plausibility_limits` | tat_definition | Maximum plausible duration, beyond which a row is excluded as a data error |

**INTERMEDIATE**

| Model | Grain | Purpose |
|---|---|---|
| `int_workflow_events__unioned` | workflow instance × canonical event × event sequence | All sources in one canonical event shape |
| `int_workflow_events__deduplicated` | workflow instance × canonical event | Chooses the event used for TAT (first occurrence by default; rule documented), flags repeats |
| `int_workflow_timelines` | workflow instance | One wide row per workflow with each canonical event timestamp, plus order-violation flags |
| `int_workflow_stage_durations` | workflow instance × stage | Duration, completeness and negative-duration flags |
| `int_tat_outlier_thresholds` | tat_definition × priority | Q1, Q3, IQR and the statistical outlier threshold |

### 6.2 Dimensions

| Dimension | Grain | Notes |
|---|---|---|
| `dim_date` | calendar day | Day of week, week, month, quarter, holiday flag (if a source is available) |
| `dim_time_of_day` | hour of day (0–23) | Includes `shift_code` from `seed_shifts`. Replaces a separate `dim_shift`. |
| `dim_department` | department | Department or lab section, type, parent (for drill-down) |
| `dim_location` | location | Site or facility. Only if the source has one. |
| `dim_test` | orderable test | Test code, name, category (chemistry, hematology…). Lab only. |
| `dim_encounter_type` | encounter type | ED, inpatient, outpatient, plus arrival mode where available |
| `dim_priority` | priority / acuity | STAT/routine (lab), ESI 1–5 (ED) — one dimension with `priority_scheme` |
| `dim_workflow_stage` | workflow_type × stage | From the seed: name, order, sequential or parallel |
| `dim_tat_definition` | TAT definition | From the seed: start and end events, description |
| `dim_disposition` | disposition | Admit, discharge, transfer, left without being seen… ED only. |

Only dimensions the chosen dataset can populate are built in MVP 1.

### 6.3 Facts

| Fact | Grain (one row per…) | Key measures |
|---|---|---|
| `fct_lab_workflows` | lab order line (one orderable test on one order and specimen) | Event timestamps, priority, test, department, completeness flags |
| `fct_ed_visits` | ED visit (encounter) | Event timestamps, acuity, disposition, arrival mode, completeness flags |
| `fct_workflow_stage_durations` | workflow instance × stage | `stage_minutes`, `is_stage_eligible`, `exclusion_reason` |
| `fct_turnaround_times` | workflow instance × TAT definition | `tat_minutes`, `target_minutes`, `is_within_target`, `is_delayed`, `is_tat_eligible`, `exclusion_reason`, `is_statistical_outlier`, plus date, hour, department, priority, test and encounter-type keys |

`fct_turnaround_times` is the **main fact for metrics**. It is anchored to the **start event** of each TAT definition: its date, hour and shift come from the start timestamp (local time).

### 6.4 Marts

| Mart | Grain | Notes |
|---|---|---|
| `mart_tat_daily` | date × department × tat_definition × priority | Additive measures (volume, eligible, within-target, delayed, sum minutes) plus daily median/P90, **marked non-additive** |
| `mart_department_performance` | month × department × tat_definition | Scorecard: volume, median, P90, within-target %, MoM change |
| `mart_bottlenecks` | week × department × workflow_type × stage | Stage mean/median, total stage minutes, share of the complete-path total |
| `mart_target_compliance` | month × department × tat_definition × priority | Within-target %, goal, status |
| `mart_hourly_patterns` | department × tat_definition × day_of_week × hour | Volume, median, delay rate over the full dataset window |
| `mart_ed_tat` / `mart_lab_tat` | as `mart_tat_daily`, filtered | **Later.** Only if workflow-specific attributes justify them. |
| `mart_pipeline_status` (ops) | pipeline run × model/test | Built from dbt `run_results.json` and `dq.*` results |

**Important rule:** medians and percentiles **cannot be rolled up** from marts. Any filtered or aggregated percentile is computed at query time from `fct_turnaround_times` through the semantic layer. Marts serve fixed-grain views, exports and fast KPI tiles.

### 6.5 Relationships (star)

`fct_turnaround_times` → `dim_date`, `dim_time_of_day`, `dim_department`, `dim_location`, `dim_test`, `dim_encounter_type`, `dim_priority`, `dim_tat_definition`, `dim_disposition`
`fct_workflow_stage_durations` → the same dimensions, plus `dim_workflow_stage`
`fct_turnaround_times.workflow_key` ↔ `fct_lab_workflows` / `fct_ed_visits` (degenerate key used for drill-through)

---

## 7. Governed Metrics

**Rules that apply to every metric**
- Base table: `fct_turnaround_times`, unless stated otherwise. Base filter: `is_tat_eligible = true`.
- **One `tat_definition` per query.** Mixing definitions (e.g. lab order→verify with ED length of stay) is blocked by the semantic layer.
- Percentile method: DuckDB `quantile_cont` (linear interpolation), used everywhere.
- Small-sample suppression: median and mean need n ≥ 10; P90 needs n ≥ 30; period change needs n ≥ 30 in both periods (configurable). Below these thresholds the value is shown greyed out with "insufficient volume".
- Standard filters: date range (start-event date), department, location, encounter type, priority/acuity, shift, test / test category, disposition, workflow type.
- Metrics are defined once in `semantic/`. The dashboard and AI cannot compute TAT metrics any other way.

| ID | Metric | Business meaning | Calculation | Grain of computation | Limitations |
|---|---|---|---|---|---|
| M01 | `volume` | Workflows started in the period | `count(*)` of rows for the TAT definition (eligible or not) | Any filter combination | Includes incomplete workflows. Compare with M02. |
| M02 | `eligible_volume` | Workflows usable for TAT | `count(*) where is_tat_eligible` | Any | Difference from M01 = exclusions (see M14) |
| M03 | `median_tat` | Typical turnaround | `quantile_cont(tat_minutes, 0.5)` | Query-time only | Non-additive. Not sensitive to tail changes. |
| M04 | `mean_tat` | Average turnaround, used for decomposition | `avg(tat_minutes)` | Any | Pulled by outliers. Show beside the median, never in its place. |
| M05 | `p90_tat` | Tail experience: 90% finish within this time | `quantile_cont(tat_minutes, 0.9)` | Query-time only | Unstable when n < 30. Non-additive. |
| M06 | `within_target_pct` | Share meeting target | `count(tat ≤ target) / count(target is not null)` | Any | Targets come from `seed_tat_targets`. Demo targets are labelled as demo, not clinical standards. |
| M07 | `delayed_cases` | Cases over target | `count(tat > target)` | Any (additive) | Only rows with a defined target |
| M08 | `delay_rate` | Share over target | M07 / `count(target is not null)` | Any | Equals 1 − M06 |
| M09 | `stage_median` / `stage_mean` | Typical time spent in a stage | Over `fct_workflow_stage_durations where is_stage_eligible` | workflow_type × stage, plus filters | A missing event removes the stage row. Parallel stages are reported separately. |
| M10 | `stage_contribution_pct` (bottleneck contribution) | Share of total workflow time spent in a stage | `sum(stage_minutes) / sum(core path minutes)` over the **complete-path cohort** (all core stages present and valid) | Stage × filters | Uses means and sums, because medians cannot be decomposed. Excludes incomplete paths, so the coverage % must be shown. |
| M11 | `change_vs_previous` | Movement against a comparison period | Relative: `(cur − prev) / prev`. For percentage metrics, the absolute difference in percentage points. | Any metric × comparison window | Previous period = the window of equal length just before. Seasonality is not adjusted for. |
| M12 | `stage_change_contribution` | Which stage drove a change in mean TAT | `Δ mean_stage / Δ mean_core_total` for the complete-path cohort (sums to 100%) | Stage × two periods | Exact for means only. A median change is described, not decomposed. |
| M13 | `outlier_rate` | Share of unusually long cases | `count(is_statistical_outlier) / eligible_volume`, where outlier = `tat > Q3 + 3×IQR` per tat_definition × priority | Any | Thresholds are computed over the full dataset window and refreshed on each build. These rows stay **in** the metrics, unlike implausible values. |
| M14 | `exclusion_rate` (DQ) | Share of rows unusable for TAT, by reason | `count(not is_tat_eligible) / volume` grouped by `exclusion_reason` | Any | Shown in the Pipeline view. A high rate means the TAT figures are less reliable. |

**Status thresholds (dashboard colour), configurable in the seed:**
- Within-target %: green ≥ goal; amber ≥ goal − 5 pp; red below that.
- Median/P90 against target: green ≤ 90% of target; amber 90–100%; red > target.

**Exclusion reasons (controlled list):** `missing_start_event`, `missing_end_event`, `negative_duration`, `implausible_duration`, `cancelled`, `duplicate_workflow`, `out_of_order_events`.

**Semantic layer implementation — OPEN (decide in Phase 4):** use dbt MetricFlow semantic models and metrics as the governed definitions. If MetricFlow's DuckDB/percentile support is not enough for local querying, keep the same YAML as the single source of truth and generate SQL from it with a thin, tested metric registry in the API. Either way there is only **one definition file per metric**.

---

## 8. Data Quality

### 8.1 Rules

| Rule | Where | Severity |
|---|---|---|
| Unique workflow / encounter IDs | dbt `unique` on staging PKs. `unique_combination_of_columns` on every fact grain. | error |
| Required IDs and anchor timestamps not null | dbt `not_null` | error |
| Valid department, test and priority relationships | dbt `relationships` to dims | error (warn on staging) |
| Accepted values (status, priority, disposition, canonical events) | dbt `accepted_values` / relationship to seed | error |
| Chronological order (e.g. collect ≤ receive ≤ verify) | Singular test on `int_workflow_timelines`, `warn_if: >1%`, `error_if: >5%` | threshold |
| No negative TAT among eligible rows | `dbt_utils.expression_is_true: tat_minutes >= 0` where eligible | error |
| Duplicate-event detection | Singular test: same workflow, same canonical event, more than one occurrence → flag and count | warn |
| Row reconciliation | Singular test: staging workflow count = fact count + documented exclusions | error |
| Logic correctness | **dbt unit tests** for stage durations, target flags, eligibility and shift assignment, using fixed inputs and expected outputs | error |
| Freshness | `dbt source freshness` on `_ingested_at`. For a static historical dataset this measures **pipeline load recency, not data recency**, and the UI says so. | warn |
| Missingness monitoring | Python: null rate per key timestamp per month, with alerts on jumps | warn |
| Unexpected distribution change | Python: monthly TAT distribution against the trailing baseline (KS statistic or PSI). Volume z-score against the trailing 8 weeks. | warn |
| Plausibility | `seed_plausibility_limits`. Rows beyond the limit get `implausible_duration`. | flag |

### 8.2 How dbt and Python checks work together

1. **Before dbt:** Python profiling of the raw data (types, nulls, ranges, duplicates) → `dq.profile_results`. Gross schema breaks stop the pipeline.
2. **During dbt:** `dbt build` runs models and tests in DAG order. An error-severity failure stops downstream models from building.
3. **After dbt:** Python checks needing statistics or history (drift, volume anomalies, missingness trends) → `dq.check_results`.
4. **Publish:** `run_results.json`, `manifest.json` and `dq.*` are parsed into `mart_pipeline_status`, which feeds the Pipeline view. The CI publish step is blocked if any error-severity check fails.

---

## 9. Dashboard Requirements

**Quality bar:** comparable to a polished Power BI or Tableau build. Clear visual hierarchy, a consistent grid, deliberate typography, and no default chart styling.

### 9.1 Pages

**1. Executive View**
- KPI tiles: Median TAT · P90 TAT · Within Target % · Delayed Cases · Volume · Change vs Previous Period. Each has a sparkline, a delta arrow and a status colour.
- Trend: median and P90 over time with a target reference line and a ghosted comparison-period line.
- Department scorecard: a sorted table with conditional status, linked to the operational view.
- Top 3 evidence-backed findings (from the AI layer, with an evidence link).

**2. Operational Analysis**

| Need | Visual |
|---|---|
| Department performance | Dot-range plot (median dot, P90 end of the range) per department, sorted, with a target line |
| TAT trends | Line chart (day/week/month toggle) with target and comparison period |
| Workflow-stage decomposition | Horizontal stacked bar of mean stage minutes by department (sequential stages only) |
| Change decomposition | Waterfall: previous mean TAT → stage contributions → current mean TAT |
| Volume vs TAT | Combo chart (volume bars plus median line) or scatter (department-days) |
| Target compliance | Bullet charts per department/test against goal |
| Hour/day patterns | Heatmap of day of week × hour (sequential single-hue scale) for median TAT or delay rate, with n in the tooltip |
| Distribution | Histogram or ECDF with median, P90 and target markers |
| Outlier analysis | Outlier-rate trend plus a table of outlier cases → case timeline drill-through |
| Bottleneck analysis | Ranked stages by contribution %, with the complete-path coverage % shown |
| Comparison periods | A global selector (previous period / same period last year) applied to all visuals |

**3. Pipeline & Data Quality** (§10)
**4. Ask H-Analyze** (AI assistant, §11)
**5. Metric Catalog** (generated from `semantic/`: definition, formula, limitations)

### 9.2 Filters
Global filter bar: date range, department, location, workflow type, **TAT definition (single-select, required)**, encounter type, priority/acuity, shift, test category, disposition, status (within target / delayed). Filter state lives in the URL, so every view can be shared as a link.

### 9.3 Interaction
- **Cross-filtering:** clicking a department, hour cell or stage filters the other visuals. Active filters appear as removable chips.
- **Drill-down:** organization → department → test category / test → case list → **case timeline** (a Gantt of events for one de-identified workflow).
- **Tooltips:** value, n, median, P90, target, and the delta against the comparison period.
- **Reference lines:** target and goal on every relevant chart.
- **Small-n handling:** values below the suppression threshold are greyed out and labelled.

### 9.4 Colour semantics
- **Green** = target met · **Amber** = approaching threshold · **Red** = outside threshold. Used **only** for target status.
- Everything else uses neutral greys plus one accent colour for the selected series. The comparison period is a lighter neutral tone.
- Heatmaps use one sequential hue. Status is never shown by colour alone: an icon or label goes with it (for colour-vision deficiency).
- Light theme first. Contrast meets WCAG AA.

---

## 10. Data Quality / Pipeline View

A technical page showing that the dashboard rests on a governed pipeline.

| Panel | Content |
|---|---|
| Run status | Last pipeline run (time, duration, commit SHA, CI run link) |
| Models | Models built / failed, by layer |
| Tests | Passed / warned / failed, with a list of failures and their severity |
| Freshness | Source load time, with an honest note about static data |
| Row counts | Raw → staging → intermediate → fact, with reconciliation (the funnel explains every dropped row) |
| Exclusions | Exclusion rate by reason (M14) and trend |
| Null rates | Key timestamps by month (small multiples) |
| Drift / anomalies | Latest drift and volume-anomaly results |
| Lineage summary | Compact DAG from `manifest.json` (source → fct → mart → dashboard/AI exposures), with a link to the full dbt docs site |
| Metric coverage | Metrics defined, and which pages and AI tools use them |

---

## 11. AI Analytics

### 11.1 Core principle
**The assistant never invents a cause.** It may only report what governed metrics and approved methods return, and it must state what the data cannot show.

### 11.2 Required reasoning pipeline

```
User question
 → intent + metric interpretation (map to metric IDs, filters, periods)
 → choose a governed metric or approved analytical method
 → generate the query (from the semantic layer only; no free-form SQL in MVP)
 → execute and validate the result (n thresholds, DQ status, exclusion rate)
 → evidence-backed narrative (numbers only from results)
 → visualization spec (chart rendered by the dashboard's own components)
 → limitations (missing data, sample size, assumptions, no causal claim)
```

### 11.3 Approved analytical methods (tools the LLM can call)

| Tool | Answers |
|---|---|
| `list_metrics` / `describe_metric` | What can be measured, and how |
| `query_metric(metric, filters, group_by, period)` | Any governed metric |
| `compare_periods(metric, period_a, period_b, by)` | "Did TAT increase?", ranked change by dimension |
| `decompose_change(tat_definition, period_a, period_b)` | Stage contribution to a change in mean TAT (M12), plus a mix-vs-rate split across departments or shifts |
| `rank_bottlenecks(filters)` | Stage contribution (M10) |
| `pattern_by_time(metric, filters)` | Hour, day and shift patterns |
| `get_data_quality_status(filters)` | Exclusion rate, failed tests and coverage that affect confidence |

**Example question → method:**
- *Why did TAT increase?* → `compare_periods` + `decompose_change` + `get_data_quality_status`
- *Which department deteriorated most?* → `compare_periods(by=department)` with the n threshold
- *Where is the main bottleneck?* → `rank_bottlenecks`
- *Which time of day has the highest delay rate?* → `pattern_by_time(delay_rate)`
- *Which stage contributes most to total TAT?* → `rank_bottlenecks`

### 11.4 Output contract (structured, then rendered)

```
Finding:        Median ED arrival-to-departure TAT increased 14% (212 → 242 min), Mar vs Feb.
Primary
contributor:    Provider→Disposition mean time rose 12 min (≈ 41% of the mean increase).
Evidence:       68% of the increase came from evening-shift encounters (n = 1,840 vs 1,795).
Limitations:    Staffing and census data are not in the dataset, so staffing cannot be
                identified as the cause. 6.2% of visits were excluded (missing departure time).
Confidence:     Moderate (n sufficient; exclusion rate above 5%).
Evidence links: [query #a1] [query #a2] [chart]
```
*(Illustrative numbers only.)*

### 11.5 Guardrails
1. **Numeric grounding check:** every number in the narrative must match a value in a tool result (within rounding), or the response is rejected and regenerated.
2. **Causal language control:** words like "caused by" or "because of" are not allowed. Use "associated with", "contributed", "coincided with". Causes outside the data (staffing, equipment, policy) can only be named as **hypotheses to investigate**, together with the data that would be needed to test them.
3. **Answerability check:** questions the data cannot answer get an explicit "not answerable with the current data" plus what is missing.
4. **Privacy:** only aggregated results are sent to the LLM, never row-level records.
5. **Data quality awareness:** an active error-severity DQ failure or a high exclusion rate lowers the stated confidence and is mentioned.
6. **Healthcare-only scope:** off-domain questions are declined.
7. **Audit log:** question, tool calls, queries, results and final answer are stored, and each finding can be re-run.
8. **Evaluation:** a golden set of about 25 questions with expected metrics, methods and answers. Tool-layer tests are deterministic and run in CI. LLM evaluation runs offline before each release.

**LLM provider:** behind a small provider interface. An Anthropic Claude model is the recommended default. The model is configurable, and its API key is a server-side secret.

---

## 12. User-Uploaded Healthcare Data (Future — Phase 8)

Not built in MVP. The architecture leaves room for it because the **canonical event model** already separates source-specific staging from shared logic.

```
upload (CSV/XLSX)
 → PHI screen (detect likely identifiers: names, MRN-like patterns, DOB, addresses, phone)
   → block, or require de-identification before continuing
 → schema detection + type inference
 → profiling: missingness, duplicates, ranges, cardinality
 → healthcare relevance gate (must map to a healthcare entity/workflow, otherwise reject)
 → candidate dimensions / measures / timestamps
 → healthcare-specific suggestions ("these 4 timestamps look like a lab workflow")
 → user confirms the mapping to canonical events (human in the loop)
 → generate source + staging model from a template → reuse the int/fct/mart layers
 → dashboard generated from standard TAT views
 → natural-language analysis with the same AI rules (§11)
```

Isolation: each upload gets its own schema or database file, with a retention limit, and is never mixed with the flagship data.

---

## 13. Tech Stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | **React + TypeScript** (Vite) | Type safety and component reuse. The standard stack for a polished, interactive dashboard. |
| Charts | **Apache ECharts** | Free. Supports heatmaps, waterfalls, brush/cross-filter, mark lines and rich tooltips. Can be fully styled, so it avoids the default-chart look. |
| UI / state | Tailwind CSS, TanStack Query, URL-synced filter state | Consistent design tokens, cached API calls, shareable views |
| Backend | **FastAPI + Python** (Pydantic) | Typed API contracts, OpenAPI docs for free, same language as the data tooling |
| Transformation | **SQL + dbt-core + dbt-duckdb** | The industry-standard analytics-engineering tool: tests, docs, lineage, unit tests, semantic layer |
| Analytical DB | **DuckDB** | Embedded and free. Columnar and fast for analytical queries. Native `quantile_cont`. Reads CSV/Parquet directly. A dbt adapter switch moves it to Postgres, Snowflake or MotherDuck later. |
| Python data | **Polars** for ingestion and profiling. Pandas only where a library requires it. | Fast and memory-efficient |
| Quality | dbt tests + dbt_utils (+ optionally dbt-expectations), Python checks with SciPy | Covers rule-based and statistical checks |
| Tooling | `uv` (Python env/lockfile), SQLFluff, Ruff, ESLint, pytest, Vitest, pre-commit | Reproducibility and code quality |
| CI/CD | **GitHub Actions** | Free for public repos. Lint, build, test, docs deploy. |
| Packaging | Docker (API plus the built DuckDB file, read-only) | One portable deploy unit |
| Hosting (decide in Phase 7) | Frontend and dbt docs: a static host (GitHub Pages, Cloudflare Pages, Netlify or Vercel). API: a free or low-cost container host (e.g. Hugging Face Spaces, Render, Fly.io, Google Cloud Run). | Static hosting is free. Free container tiers change often, so verify terms when deploying. |

**Not used (avoids overengineering):** no microservices, no Kubernetes, no message queues, no separate orchestration tool in MVP (`make` + GitHub Actions is enough), no cloud warehouse.

---

## 14. Dataset Strategy

**Status: no dataset selected.** Selection is the main deliverable of Phase 1.

### 14.1 Selection checklist (each item must pass, with evidence recorded in `docs/datasets/<name>.md`)

- [ ] **Real healthcare data** (preferred), or clearly labelled synthetic data (fallback)
- [ ] **Provenance documented:** publisher, collection method, version, retrieval date, checksum
- [ ] **License / terms verified** and allow public portfolio and demo use, **including showing derived results publicly**
- [ ] **Redistribution rights checked:** can a sample be committed as a test fixture, or must CI use synthetic fixtures?
- [ ] **No PHI** and no re-identification risk in what is displayed
- [ ] **Event-level timestamps** for at least 3 workflow events per instance (enough for 2 or more stages)
- [ ] **Sufficient volume:** at least ~10k workflow instances over at least 6 months (allows trends and P90 by department)
- [ ] **Useful dimensions:** at least 2 of department/location, priority/acuity, test/encounter type, disposition
- [ ] **Timezone and timestamp semantics** documented or inferable
- [ ] **A real operational question** it can answer (a bottleneck or variation worth finding)
- [ ] **Reproducible access:** stable URL or API, no manual steps that a CI or recruiter rebuild cannot repeat
- [ ] **Data quality acceptable:** missingness and ordering errors measurable and not dominant

### 14.2 Candidate categories (unverified; evaluate in Phase 1)

| Category | Typical strengths | Typical risk to check |
|---|---|---|
| Credentialed clinical research databases with ED/lab timestamps | Real event-level timestamps | Access requires credentialing. Data use agreements may **prohibit redistribution or public display**, which would rule them out for a public demo. |
| Government hospital-quality reporting (e.g. ED timeliness measures) | Public, clearly licensed | Usually **aggregated** (facility-level medians), not event-level. Good for benchmarks, weak for stage decomposition. |
| National or regional ED performance statistics | Public, long time series | Aggregated. Few stages. |
| Open patient-flow / process-mining event logs (healthcare) | Event-level, designed for workflow analysis | Check license, real vs simulated origin, healthcare specificity, size |
| Synthetic EHR generators | No PHI, legal, unlimited | Not real. Timestamps may not reflect real operational behaviour. |

**Decision rule:** prefer a real, event-level, openly licensed dataset. If none passes the checklist, use (a) a real public aggregated dataset as a benchmark layer **plus** (b) a transparent, documented, seeded synthetic event-level generator calibrated to published figures. It must be labelled "synthetic" everywhere it appears. The decision is recorded in an ADR.

---

## 15. Portfolio Value

**Five-minute recruiter path:**
1. **README (30 s):** one-line positioning, dashboard screenshot, live demo link, architecture diagram, skills-evidence table.
2. **Executive View (1 min):** KPIs, trend and a finding card.
3. **Operational drill-down (1 min):** department → stage decomposition → case timeline.
4. **Pipeline & DQ view (1 min):** tests passed, reconciliation funnel, lineage.
5. **Ask H-Analyze (1 min):** "Why did TAT increase?" → evidence plus limitations.
6. **dbt docs / metric catalog (30 s):** grain, tests, metric definitions.

| Area | Visible evidence |
|---|---|
| Analytics Engineering | Layered dbt project, star schema, documented grain, unit tests, generic and singular tests, lineage, semantic YAML, CI badge |
| Analytics | Median/P90/compliance metrics, bottleneck contribution, change decomposition, distributions, written analysis notes |
| BI | A polished dashboard with cross-filters, drill-through, reference lines, comparison periods and meaningful colour |
| AI | Tool-based, evidence-grounded assistant with limitations, a grounding check and an evaluation set |
| Healthcare domain | Lab and ED workflow stages, STAT/routine and acuity handling, interface/result-availability delay, honest clinical scope |

---

### 15.1 Permanent product requirement: public no-login recruiter demo

**H-Analyze must ultimately have a public, no-login recruiter demo comparable to Signal and ResolveDesk.** A recruiter must not need PhysioNet credentials, a local installation, Python, dbt or any database setup.

The public experience must eventually show:
- a polished analytical dashboard;
- turnaround-time findings;
- pipeline and data-quality evidence;
- metric definitions;
- a lineage overview;
- evidence-grounded analytics interaction.

Every architecture decision must keep this deliverable possible using **open demo data or safely derived data only** (ADR-004). Phase 2 builds no UI. It keeps the path open: the whole demo pipeline rebuilds from open sources, every analytical row carries a `data_tier`, and the analytical layer exposes no invalid calendar fields.

## 16. Product Relationship (ProbeSyQ family)

| Product | Focus |
|---|---|
| **Signal by ProbeSyQ** | Outbreak intelligence and surveillance |
| **ResolveDesk by ProbeSyQ** | Healthcare application support and workflow-issue resolution |
| **H-Analyze by ProbeSyQ** | Healthcare analytics engineering and decision intelligence |

The three products share a brand and a healthcare focus. **There are no technical integrations between them at present.** Possible future links (e.g. ResolveDesk interface-issue tickets as context for lab interface-delay analysis) are ideas only and must not be described as existing features.

---

## 17. MVP Boundary (MVP 1)

**In scope**
- One verified public healthcare dataset (or the documented fallback from §14.2)
- Reproducible ingestion with checksums
- dbt pipeline: staging → intermediate → dims/facts → core marts
- Canonical event model and stage/TAT seeds for **one** workflow type
- Governed metrics M01–M14
- Data-quality tests (dbt and Python) plus unit tests
- Dashboard: Executive View, Operational Analysis, Pipeline & DQ view, Metric Catalog
- Bottleneck analysis and change decomposition
- Evidence-grounded AI assistant with the core tools from §11.3 and the guardrails from §11.5
- Documentation: README, dbt docs, metric catalog, dataset record, ADRs
- Public recruiter-facing deployment

**Out of scope for MVP 1:** user uploads, a second workflow type (unless the dataset makes it cheap), authentication and multi-tenancy, real-time ingestion, forecasting and ML, free-form AI SQL, PDF export, mobile layouts beyond basic responsiveness.

**Definition of done:** a clean clone passes `make build`, `dbt build` passes, CI is green, the dashboard is live, 5 golden AI questions return grounded answers, and the README 5-minute path works.

---

## 18. Roadmap

Each phase ends with something that can be shown and tested.

| Phase | Deliverables | Exit criteria |
|---|---|---|
| **1. Blueprint + dataset selection** | This blueprint. Dataset shortlist scored against §14.1. Dataset decision ADR. | One dataset (or the fallback) passes the checklist. License documented. |
| **2. Repository / data foundation** | Repo structure, `uv`/pre-commit/linters, ingestion script, raw tables, profiling report, CI skeleton | `make ingest` reproduces raw tables with matching checksums. CI green. |
| **3. dbt modeling** | Sources, staging, seeds, intermediate event model, dims and facts with grain tests | `dbt build` green. Reconciliation test passes. ERD and lineage in dbt docs. |
| **4. Metrics + validation** | Semantic layer decision (§7), metric definitions, marts, unit tests, Python DQ checks, pipeline-status mart | Metric results match hand-checked SQL on fixtures. DQ results in `dq.*`. |
| **5. Dashboard** | FastAPI metric and pipeline endpoints. React pages: Executive, Operational, Pipeline, Catalog. | All visuals use metric endpoints only. Cross-filter and drill-through work. Type-check and build pass in CI. |
| **6. AI analytical assistant** | Tool layer, orchestration, output contract, grounding check, audit log, golden question set | Golden set passes. No ungrounded numbers. Limitations always present. |
| **7. Public recruiter demo** | Hosting, dbt docs site, README walkthrough, screenshots, short demo video (optional) | Live URL works from a clean browser. 5-minute path checked. |
| **8. Generalization / uploads** | Second workflow type, then the upload pipeline (§12) behind a feature flag | Second dataset onboarded with only a new staging model and seeds |

---

## 19. Risks / Guardrails

| Risk | Mitigation |
|---|---|
| Unsupported causal claims | AI language control, required limitations, hypotheses kept separate from findings, decompositions described as contributions only |
| Data leakage (PHI in the demo, row-level data sent to the LLM, future-information leakage in any later forecasting) | Public/de-identified data only, PHI screen on uploads, aggregates only to the LLM, time-based splits if forecasting is ever added |
| Dataset licensing | §14 checklist, terms recorded in the dataset record, no redistribution without rights (synthetic CI fixtures otherwise) |
| PHI | No identifiers in marts or UI, small-n suppression, case drill-through uses surrogate IDs only |
| Invalid metric definitions | Metrics defined in YAML with unit tests and hand-checked fixture results, reviewed in PRs |
| Duplicated metrics | Semantic layer as the single source. The dashboard and AI cannot query facts directly for metric values. A CI check flags percentile SQL outside the metric layer. |
| Incorrect timestamp assumptions | Declared timezone per source, UTC duration maths, chronological tests, documented event-selection rule (first or last), plausibility limits |
| Poor dimensional grain | Grain declared in `meta.grain` and enforced by a uniqueness test. No fan-out joins (relationship tests and row-count checks across joins). |
| Misleading dashboards | Median and P90 shown together, n in tooltips, small-n suppression, axes starting at zero for bars, colour only for status, comparison windows of equal length, exclusion rate visible |
| AI hallucination | Tool-only data access, numeric grounding check, answerability check, golden-set evaluation, audit log |
| Overengineering | MVP boundary (§17), one workflow first, no microservices, a new tool only with an ADR justifying it |
| Non-additive metric misuse | Percentiles computed only at query time. Mart percentile columns labelled non-additive. |

---

# Blueprint Summary

## Final Product Definition
**H-Analyze by ProbeSyQ: Healthcare Analytics Engineering & Decision Intelligence.** A healthcare-only platform that turns clinical and operational data into tested analytical models, governed metrics, interactive dashboards and evidence-grounded insights. Its flagship use case is turnaround-time analytics for lab and ED workflows. It is not clinical decision support, not a generic BI tool, and it does not make causal claims.

## MVP Scope
One verified dataset → reproducible ingestion → dbt layered model on a canonical workflow-event design (one workflow type) → governed TAT metrics M01–M14 → dbt and Python data-quality checks → dashboard (Executive, Operational, Pipeline & DQ, Metric Catalog) → bottleneck and change decomposition → grounded AI assistant → documentation → public demo. No uploads, auth, real-time data or ML.

## Proposed Architecture
Python ingestion → DuckDB `raw` → profiling → dbt (staging → intermediate → dims/facts → marts) → semantic layer (YAML, single source of truth) → FastAPI (metric, pipeline and AI endpoints) → React + TypeScript + ECharts dashboard. GitHub Actions for CI/CD. Static hosting for the frontend and dbt docs, and a container host for the API. LLM behind a provider interface, with tool-only data access.

## Proposed Data Model
Seeds (event map, stages, TAT definitions, targets, shifts, plausibility limits) → `int_workflow_events__unioned` → `int_workflow_timelines` → `int_workflow_stage_durations`. Dimensions: date, time_of_day (with shift), department, location, test, encounter_type, priority, workflow_stage, tat_definition, disposition. Facts: `fct_lab_workflows` (order line), `fct_ed_visits` (visit), `fct_workflow_stage_durations` (workflow × stage), `fct_turnaround_times` (workflow × TAT definition). Marts: tat_daily, department_performance, bottlenecks, target_compliance, hourly_patterns, pipeline_status, each with a declared grain.

## Metric Catalog
Volume, eligible volume, median TAT, mean TAT, P90 TAT, within-target %, delayed cases, delay rate, stage median/mean, stage contribution (bottleneck), change vs previous period, stage change contribution, outlier rate, exclusion rate. One TAT definition per query. `quantile_cont`. Small-n suppression. Percentiles computed at query time only.

## Dashboard Requirements
BI-grade polish. Executive KPIs with sparklines and deltas. Operational views: department dot-range, trends with target and comparison lines, stage stacked bars, change waterfall, volume vs TAT, bullet compliance, hour×day heatmap, distribution/ECDF, outliers, bottleneck ranking. Global URL-synced filters, cross-filtering, drill-down to the case timeline, rich tooltips, reference lines. Green, amber and red used only for target status, with neutral colours everywhere else.

## AI Analytics Rules
Question → intent/metric mapping → governed metric or approved method → semantic-layer query → validated result → narrative with numbers from results only → visualization → limitations. No invented causes. Numeric grounding check. Causal-language control. Answerability check. Aggregates only sent to the LLM. Data-quality-aware confidence. Audit log. Golden-set evaluation.

## Dataset Selection Criteria
Real (preferred) healthcare data, documented provenance, license allowing public demo use, no PHI, event-level timestamps (≥3 events), enough volume (~10k+ instances, ≥6 months), useful dimensions, known timezone semantics, a real operational question, reproducible access, acceptable quality. Fallback: real aggregated benchmark plus a transparent labelled synthetic event-level generator. **No dataset selected yet.**

## Development Phases
1 Blueprint + dataset selection → 2 Repo/data foundation → 3 dbt modeling → 4 Metrics + validation → 5 Dashboard → 6 AI assistant → 7 Public recruiter demo → 8 Generalization/uploads. Each phase has testable exit criteria (§18).

## Recruiter Value
In five minutes a recruiter sees a production-style analytics-engineering pipeline (dbt layers, star schema, grain, tests, lineage, CI), governed healthcare metrics, a BI-quality dashboard with real drill-down, an AI assistant that shows its evidence and limits, and genuine knowledge of lab and ED operations. It reads as source → modeled system → governed metrics → decisions, not CSV → charts.
