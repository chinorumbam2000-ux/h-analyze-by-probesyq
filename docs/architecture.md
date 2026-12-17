# Architecture

Status: **Phase 2, analytics-engineering foundation.** Layers marked *future* are not built yet.

```text
Healthcare Source Data          open MIMIC demos (ODbL) | synthetic fixtures | [credentialed: local only, later]
        ↓
Source Acquisition              h-analyze download: official PhysioNet URLs, SHA-256 pinned in data/source_manifest.yml
        ↓
DuckDB Raw Layer                raw_mimic_ed.*, raw_mimic_hosp.* (all VARCHAR, unchanged) + raw_meta.load_log
        ↓
dbt Staging                     stg_mimic_ed__*, stg_mimic_hosp__*: typed, renamed, quality flags, no business logic
        ↓
Intermediate / Event Normalization
                                int_workflow_events__unioned → int_workflow_event_milestones → int_workflows
                                → int_turnaround_times__evaluated (config-driven by seeds)
        ↓
Analytical Facts & Marts        fct_turnaround_times (core) · ops_source_reconciliation, ops_tat_reconciliation (ops)
        ↓
Governed Metrics                (Phase 4, future) semantic layer; Phase 2 documents the implemented metrics in metrics.md
        ↓
Dashboard / AI Analytics        (Phases 5–7, future) public no-login recruiter demo on open-demo data
```

## Build targets

| Target | Source data | DuckDB file | Where it runs |
|---|---|---|---|
| `demo` | MIMIC-IV-ED Demo 2.2 + MIMIC-IV Demo 2.2, downloaded and verified | `warehouse/h_analyze_demo.duckdb` (gitignored) | Locally and in CI (`open-demo` job) |
| `fixtures` | `data/fixtures/synthetic/` (hand-written, committed) | `warehouse/h_analyze_fixtures.duckdb` (gitignored) | Locally and in CI (`foundation` job, Linux and Windows) |
| `full` *(not defined)* | Credentialed MIMIC-IV-ED 2.2 + MIMIC-IV 3.1 | Outside the repo and outside synced folders | Builder's machine only, after access (ADR-001, ADR-004) |

Same dbt project, same models, same tests. Every analytical row carries `data_tier`.

## Repository layout

```text
h-analyze-by-probesyq/
├── README.md · NOTICE.md · pyproject.toml · uv.lock · .python-version
├── .github/workflows/ci.yml        CI: leak guard, lint, dbt parse/compile, fixture build + tests; open-demo build
├── docs/
│   ├── adr/                        ADR-001 … ADR-005
│   ├── architecture.md · data-policy.md · metrics.md
│   ├── master-blueprint.md         product blueprint (amended by the ADRs)
│   └── dataset-selection.md        Phase 1 dataset evaluation (v1.1)
├── data/
│   ├── source_manifest.yml         THE list of datasets, URLs, files, checksums, licences
│   ├── raw/                        downloads (gitignored)
│   ├── external/                   future reference data (gitignored)
│   └── fixtures/synthetic/         committed synthetic CSVs (source column layout, no real rows)
├── analytics/dbt/
│   ├── dbt_project.yml · profiles.yml · packages.yml · package-lock.yml
│   ├── models/staging/{mimic_ed,mimic_hosp}/
│   ├── models/intermediate/
│   ├── models/marts/{core,ops}/
│   ├── seeds/                      TAT definitions, event map, reason codes, lab category rules
│   ├── tests/{staging,intermediate,marts}/   singular data tests
│   └── macros/
├── src/h_analyze/                  CLI, manifest, acquisition, raw loader, leak guard
├── tests/                          pytest: acquisition, manifest, leak guard, percentiles, pipeline
└── warehouse/                      DuckDB files (gitignored)
```

## dbt layers and naming

| Layer | Schema (DuckDB) | Materialization | Naming |
|---|---|---|---|
| Sources | `raw_mimic_ed`, `raw_mimic_hosp`, `raw_meta` | tables loaded by Python | n/a |
| Seeds (configuration) | `main_config` | seed tables | `seed_<subject>` |
| Staging | `main_staging` | views | `stg_<source>__<entity>` |
| Intermediate | `main_intermediate` | tables | `int_<entity>__<verb>` |
| Marts: core | `main_core` | tables | `fct_<process>` (later `dim_<entity>`) |
| Marts: ops | `main_ops` | tables | `ops_<subject>` |

## Source tables (Phase 2 scope only)

| Source table | Why it is needed |
|---|---|
| `mimic_ed.edstays` | ED stays: arrival and departure events, disposition, arrival mode, `hadm_id` link |
| `mimic_ed.triage` | Acuity (no timestamp) |
| `mimic_hosp.patients` | Era (`anchor_year_group`) for future full-data era comparisons |
| `mimic_hosp.admissions` | Admission linkage (`HOSP_ADMITTED` proxy, Phase 3) |
| `mimic_hosp.transfers` | Care units (care-unit attribution, Phase 3) |
| `mimic_hosp.labevents` | Lab collection and result-availability events, priority |
| `mimic_hosp.d_labitems` | Lab category and fluid (Blood Gas scope rule) |

Deliberately not ingested: `vitalsign`, `pyxis`, `diagnosis`, `medrecon` (not needed for the first ED/lab TAT proof; `pyxis` arrives with the first-medication milestone in Phase 3), `poe` (no reliable link to lab results), and the ICU module. Staging also leaves out columns not needed for TAT: demographics other than era, result values, free-text comments and chief complaint (data minimisation).

## Event model

`seed_event_type_map.csv` maps `(source_table, source_column)` to a canonical event. Each event row keeps:

- `source_table`, `source_column`, `source_event_type` (e.g. `labevents.storetime`)
- `source_row_id` (stay_id or labevent_id) and the timestamp
- the canonical event and its workflow (`ED_VISIT` or `LAB_SPECIMEN`)
- care context: `care_setting`, `ed_stay_id`, `lab_priority`, `lab_category`

Milestones collapse repeats to first and last times and keep the evidence (`n_source_events`, `n_distinct_event_ts`). A repeat with the same timestamp is expected; for example, a specimen's `charttime` appears on every result row. Different timestamps for an event mapped as one-per-workflow is a conflict, caught by a test.

Sources are not forced into identical semantics: ED and lab events share a shape, not a meaning. The meaning lives in `source_semantics` in the seed and in ADR-003.

## TAT evaluation (configuration-driven)

`seed_tat_definitions.csv` declares, for each TAT definition:

- the workflow type and the start and end events;
- whether each end uses the first or last occurrence;
- unit, population, eligibility rule, support status and known limitation;
- the review threshold;
- `is_active`.

`int_turnaround_times__evaluated` creates **one row per workflow × active definition**, so no workflow is dropped. Each row gets its duration, the controlled exclusion reasons that apply (`seed_dq_reason_codes.csv`, primary reason chosen by precedence) and review flags. Adding a definition over existing events is a seed change, not new SQL.

## Toolchain

See [ADR-005](adr/ADR-005-analytics-toolchain.md): Python 3.13, uv, dbt-core 1.12.8, dbt-duckdb 1.12.0, DuckDB 2.0.1, dbt_utils 1.4.2, pytest, ruff.

## What later phases add

| Phase | Adds |
|---|---|
| 3 | Admission linkage event, first-lab and first-med milestones, care-unit attribution, dimensions (`dim_time_of_day`, `dim_acuity`, `dim_care_unit`, `dim_lab_test`, `dim_era`…), `fct_ed_visits`, `fct_lab_specimens`, stage durations |
| 4 | Semantic layer decision (MetricFlow or YAML registry), governed metrics M01–M14 as amended, marts, Python DQ checks, pipeline-status mart, demo targets |
| 5 | FastAPI metric/pipeline endpoints, React dashboard (segment comparisons, not calendar trends) |
| 6 | AI analytical assistant (aggregate-only tools, open-demo tier only; ADR-004) |
| 7 | Public no-login recruiter demo (blueprint §15.1) |
