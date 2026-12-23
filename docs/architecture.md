# Architecture

Status: **Phase 9, analytical assurance and executive interpretation.** Layers marked *future* are not built yet.

## Two execution modes

| | Published analytics mode | Local workspace mode |
|---|---|---|
| What | The public dashboard and Ask H-Analyze on the open MIMIC-IV sample | **Analyze Your Data**: a visitor's own laboratory or ED file ([workspace.md](workspace.md), [ADR-011](adr/ADR-011-local-healthcare-data-workspace.md)) |
| Engine | Python + dbt + DuckDB, at build time (below) | DuckDB-Wasm in a Web Worker, in the visitor's browser; SheetJS in a module worker for XLSX |
| Rules | dbt models, governed metric registry, controlled query engine, disclosure control | Workspace metric registry in `web/src/workspace/`: one interval engine with status codes, flag and exclusion accounting, `quantile_cont` statistics from detail records, display minimums, user-provided targets only |
| Output | Disclosure-audited static snapshot on GitHub Pages | In-memory session tables; nothing uploaded or persisted; aggregate-only downloads |

dbt does not run in the browser. The workspace page and engine load on demand, and the built site's Content-Security-Policy restricts connections to its own origin.

```text
Local workspace mode
File API (CSV | XLSX → SheetJS worker → CSV text | Parquet → hyparquet worker → text) ──► DuckDB-Wasm (Web Worker, :memory:)
   ──► ws_source (text columns) ──► profile + semantic suggestions ──► user-confirmed mapping
   ──► ws_workflows ─► ws_rows (row exclusions) ─► ws_stage_durations (status per measure)
   ──► ws_quality_flags (flags) ─► ws_turnaround_times (eligible detail) ──► workspace metric registry
   ──► template queries with bound parameters ──► Result objects ──► dashboard cards | Ask "My data" evidence
   ──► rule-based interpretation (web/src/interpret/) ──► Interpret this chart | Executive Summary | Ask interpretation intents
```

## Analytical assurance and interpretation (ADR-012)

```text
analytics/assurance/statistical-contract.yml   (one definition of every displayed calculation)
   ├── tests/reference_analytics/oracle.py     independent reference: Python standard library, no SQL, no DuckDB
   │      ├── vs published engine   (fixture + demo warehouses, 176 governed requests)
   │      └── vs workspace engine   (golden files as CSV/XLSX/Parquet, 60 seeded datasets, invariants)
   └── web/src/interpret/                      deterministic interpretation, evidence-traced, no language model
report.py ──► analytical_assurance.json (Pages build artifact; a failed comparison stops the deploy)
```

Details: [assurance.md](assurance.md), [interpretation.md](interpretation.md).

## Published analytics mode

```text
Healthcare Source Data          open MIMIC demos (ODbL) | synthetic fixtures | [credentialed: local only, later]
        ↓
Source Acquisition              h-analyze download: official PhysioNet URLs, SHA-256 pinned in data/source_manifest.yml
        ↓
DuckDB Raw Layer                raw_mimic_ed.*, raw_mimic_hosp.* (all VARCHAR, unchanged)
                                + raw_meta.load_log, dbt_node_results, relation_metrics (run metadata)
        ↓
dbt Staging                     stg_mimic_ed__*, stg_mimic_hosp__*: typed, renamed, quality flags, no business logic
        ↓
Intermediate                    linkage: int_ed_stays__enriched (admission), int_lab_specimens__ed_attributed,
                                int_lab_specimens__care_unit, int_ed_pyxis__stay_window, int_ed_stays__first_lab_collection
                                events: int_workflow_events__unioned → int_workflow_event_milestones
                                registry: int_workflows, int_workflow_populations
                                ONE interval engine: int_turnaround_times__evaluated (config-driven by seeds)
        ↓
Core: dimensions + facts        dim_time_of_day, dim_acuity, dim_lab_priority, dim_disposition, dim_arrival_mode,
                                dim_care_unit, dim_lab_test, dim_tat_definition, dim_workflow_stage
                                fct_turnaround_times, fct_ed_visits, fct_lab_specimens, fct_lab_results,
                                fct_workflow_stage_durations
        ↓
Ops marts                       ops_source_reconciliation, ops_tat_population_funnel, ops_tat_reconciliation,
                                ops_data_quality_flags, mart_pipeline_status
        ↓
Governed analytics layer        analytics/metrics/*.yml: metric, dimension, policy and product registry (ADR-007)
                                h_analyze.analytics: validate request → reject calendar → parameterized DuckDB SQL
                                (read-only) → targets + disclosure + tier → JSON result; data products; evidence
        ↓
Disclosure control              primary + complementary suppression, exact linear audit over everything
                                published together (h_analyze.analytics.disclosure; ADR-008)
        ↓
Public snapshot                 h-analyze export-dashboard → generated/dashboard/*.json: pages + single-filter
                                slices, Ask H-Analyze registry + evidence, aggregates only, audited; independent
                                scan (h-analyze scan-public, incl. evidence ↔ shown-cell cross-check); gitignored
        ↓
Dashboard                       web/: React + TypeScript + Vite + Tailwind + ECharts; StaticSnapshotProvider;
                                built and deployed to GitHub Pages by pages.yml after CI passes (ADR-009)
        ↓
Ask H-Analyze                   analytics/ask/*.yml: lexicon, registered intents bound to published visuals,
                                knowledge answers, golden questions (ADR-010). The export adds ask/registry.json and
                                evidence objects of the SAME protected results; the browser parses the question,
                                picks one intent and phrases the answer from evidence only. No LLM, no SQL, no server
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
├── .github/workflows/ci.yml        CI: leak guard, lint, dbt parse/compile, fixture build + tests; open-demo build; frontend
├── .github/workflows/pages.yml     after CI on main: rebuild from source, test, export, audit, scan, build, deploy Pages
├── docs/
│   ├── adr/                        ADR-001 … ADR-012
│   ├── architecture.md · data-policy.md · metrics.md · dashboard-requirements.md · ask-h-analyze.md
│   ├── analytical-api-contract.md  request / result / error contract of the governed query layer
│   ├── master-blueprint.md         product blueprint (amended by the ADRs)
│   └── dataset-selection.md        Phase 1 dataset evaluation (v1.1)
├── data/
│   ├── source_manifest.yml         THE list of datasets, URLs, files, checksums, licences
│   ├── raw/                        downloads (gitignored)
│   ├── external/                   future reference data (gitignored)
│   └── fixtures/synthetic/         committed synthetic CSVs (source column layout, no real rows)
├── analytics/metrics/              governed registry: metrics.yml, dimensions.yml, policy.yml, products.yml
├── analytics/ask/                  Ask H-Analyze: lexicon.yml, intents.yml, knowledge.yml, golden_questions.yml
├── analytics/assurance/            statistical-contract.yml; golden/ hand-derived expectations (ADR-012)
├── analytics/dbt/
│   ├── dbt_project.yml · profiles.yml · packages.yml · package-lock.yml
│   ├── models/staging/{mimic_ed,mimic_hosp}/
│   ├── models/intermediate/
│   ├── models/marts/{core,ops}/
│   ├── seeds/                      TAT definitions, populations, event map, pathways/stages, targets,
│   │                               reason codes, lab category rules, domain values (acuity, priority, …)
│   ├── tests/{staging,intermediate,marts}/   singular data tests
│   └── macros/
├── src/h_analyze/                  CLI, manifest, acquisition, raw loader, pipeline-status collector, leak guard
│   └── analytics/                  registry loader + validator, request contract, query engine, targets,
│                                   products, evidence, export, disclosure audit, safety scan, doc generation,
│                                   Ask H-Analyze registry validation and evidence bundles (ask.py)
├── tests/                          pytest: acquisition, manifest, leak guard, percentiles, pipeline, analytics layer;
│                                   reference_analytics/ independent reference, vectors and assurance report
├── web/                            React dashboard: src/ (data provider, charts, pages, ask/ question layer),
│                                   tests/unit (Vitest),
│                                   tests/e2e (Playwright); public/data is the copied snapshot (gitignored)
├── generated/                      public dashboard snapshots (gitignored, leak-guarded, never committed)
└── warehouse/                      DuckDB files (gitignored)
```

## dbt layers and naming

| Layer | Schema (DuckDB) | Materialization | Naming |
|---|---|---|---|
| Sources | `raw_mimic_ed`, `raw_mimic_hosp`, `raw_meta` | tables loaded by Python | n/a |
| Seeds (configuration) | `main_config` | seed tables | `seed_<subject>` |
| Staging | `main_staging` | views | `stg_<source>__<entity>` |
| Intermediate | `main_intermediate` | tables | `int_<entity>__<verb>` |
| Marts: core | `main_core` | tables | `dim_<entity>`, `fct_<process>` |
| Marts: ops | `main_ops` | tables | `ops_<subject>`, `mart_pipeline_status` |

## Source tables

| Source table | Why it is needed |
|---|---|
| `mimic_ed.edstays` | ED stays: arrival and departure events, disposition, arrival mode, `hadm_id` link |
| `mimic_ed.triage` | Acuity (no timestamp) |
| `mimic_ed.pyxis` | Pyxis medication charting milestone (identifiers and `charttime` only; no medication name) |
| `mimic_hosp.patients` | Era (`anchor_year_group`) for future full-data era comparisons |
| `mimic_hosp.admissions` | Admission linkage (`HOSP_ADMITTED` proxy) |
| `mimic_hosp.transfers` | Care units (care-unit attribution) |
| `mimic_hosp.labevents` | Lab collection and result-availability events, priority |
| `mimic_hosp.d_labitems` | Lab category and fluid (Blood Gas scope rule) |

Deliberately not ingested: `vitalsign`, `diagnosis`, `medrecon` (not needed for ED/lab TAT), `poe` (no reliable link to lab results), and the ICU module. Staging also leaves out columns not needed for TAT (data minimisation):

- demographics other than era;
- result values, reference ranges and abnormal flags;
- free-text comments and chief complaint;
- medication names and codes.

## Event model

`seed_event_type_map.csv` maps `(workflow_type, source_table, source_column)` to a canonical event. One source column can feed several workflow types: `labevents.charttime` becomes `LAB_SPECIMEN_COLLECTED` for specimens and results, and `ED_LAB_SPECIMEN_COLLECTED` for the ED stay a specimen is attributed to. Each event row keeps:

- `source_table`, `source_column`, `source_event_type` (e.g. `labevents.storetime`)
- `source_row_id` (stay_id, hadm_id, labevent_id or the Pyxis row key) and the timestamp
- the canonical event and its workflow (`ED_VISIT`, `LAB_SPECIMEN` or `LAB_RESULT`)

`event_key` includes the workflow type and id. Segment attributes (acuity, priority, care unit…) live on the workflow registry, not on events.

Milestones collapse repeats to first and last times and keep the evidence (`n_source_events`, `n_distinct_event_ts`). A repeat with the same timestamp is expected; for example, a specimen's `charttime` appears on every result row. Different timestamps for an event mapped as one-per-workflow is a conflict, caught by a test.

Sources are not forced into identical semantics: ED and lab events share a shape, not a meaning. The meaning lives in `source_semantics` in the seed and in ADR-003.

## TAT evaluation (one configuration-driven engine)

`seed_tat_definitions.csv` declares, for each TAT definition:

- the workflow type and the population code;
- the start and end events, and whether each uses the first or last occurrence;
- unit, eligibility rule, support status and known limitation;
- `requires_complete_event_set` (the partial-results rule), `flag_zero_duration` and the review threshold;
- `is_active`.

`int_workflow_populations` implements the population rules (`seed_tat_populations.csv`). `int_turnaround_times__evaluated` creates **one row per in-population workflow × active definition**. Each row gets its duration, the controlled exclusion reasons that apply (`seed_dq_reason_codes.csv`, primary reason chosen by precedence) and review flags. Out-of-population workflows are counted in the ops marts.

Every fact reads durations from this engine, never from its own SQL (ADR-006):

- `fct_turnaround_times` holds its rows one-to-one;
- the entity facts pivot them with the `tat_pivot` macro;
- the stage fact joins them by stage.

## Pipeline run (`h-analyze build`)

```text
download + verify ─► raw load ─► dbt deps ─► dbt build (everything except mart_pipeline_status)
   ─► h_analyze.pipeline_status.collect (run_results.json + manifest.json + row counts → raw_meta)
   ─► dbt build --select mart_pipeline_status ─► reconcile report
```

`h-analyze docs` runs `dbt docs generate --static` into `analytics/dbt/target/` (gitignored). The docs are local only: never deployed.

## Toolchain

See [ADR-005](adr/ADR-005-analytics-toolchain.md): Python 3.13, uv, dbt-core 1.12.8, dbt-duckdb 1.12.0, DuckDB 2.0.1, dbt_utils 1.4.2, pytest, ruff.

## What later phases add

| Phase | Adds |
|---|---|
| 3 *(done)* | Admission linkage, first-lab and Pyxis milestones, care-unit attribution, dimensions, entity and stage facts, targets, DQ flags, population funnel, pipeline-status mart. `dim_era` deferred (ADR-002 revision) |
| 4 *(done)* | Governed metric registry and controlled query engine (ADR-007), analytical API contract, five dashboard data products, public static snapshot export, bounded download retries |
| 5 *(done)* | Complementary disclosure control (ADR-008); React dashboard on a build-time static snapshot, deployed to GitHub Pages (ADR-009). No backend. |
| 6 *(done)* | Ask H-Analyze (ADR-010): deterministic, registry-driven natural-language analytics in the browser over the published, disclosure-protected results; evidence for every number; golden questions in CI. No LLM, no text-to-SQL, no server |
| 7 *(done)* | Recruiter packaging, technical proof, maintenance |
| 8 *(done)* | Healthcare Data Workspace (ADR-011): visitors' own laboratory or ED files analysed locally with DuckDB-Wasm; semantic mapping, quality accounting, generated dashboard, Ask H-Analyze "My data" |
| 9 *(done)* | Analytical assurance and executive interpretation (ADR-012): statistical contract, independent reference implementation, golden, format-equivalence and seeded differential tests, `analytical_assurance.json`; data reliability levels; rule-based chart interpretation and Executive Summary |
