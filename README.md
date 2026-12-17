# H-Analyze by ProbeSyQ

**Healthcare Analytics Engineering & Decision Intelligence**

[![CI](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq/actions/workflows/ci.yml/badge.svg)](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq/actions/workflows/ci.yml)

H-Analyze turns healthcare operational data into **tested analytical models and governed metrics**, through a reproducible analytics-engineering pipeline. Later phases build interactive decision-support dashboards and evidence-grounded AI analysis on top. The flagship use case is **turnaround-time (TAT) analytics** for emergency department and laboratory workflows, built on real de-identified clinical data from MIMIC.

> **Current phase: 2, analytics-engineering foundation.** The data pipeline, event model, first TAT fact, data-quality tests, reconciliation and CI are built and passing. Not built yet: dashboard, API and AI assistant (Phases 4–7). A public, no-login recruiter demo is a permanent requirement of the project ([blueprint §15.1](docs/master-blueprint.md)).

## What Phase 2 proves

```text
open MIMIC demo files ──► checksum-verified download ──► DuckDB raw layer
   ──► dbt staging (typed, flagged) ──► shared event model (ED + lab)
   ──► config-driven TAT evaluation ──► fct_turnaround_times ──► tests + row reconciliation
```

- **Reproducible from source.** One command downloads the open demos from PhysioNet, checks them against pinned SHA-256 values, rebuilds DuckDB from scratch and runs every model and test.
- **Honest timestamps.** Only stages the source actually records are modelled: ED arrival → departure, and lab collection → result *available in the lab system*. MIMIC has no triage, verification or interface times, and the project says so ([ADR-003](docs/adr/ADR-003-supported-workflow-stages.md)). Because MIMIC shifts dates per patient, calendar trends are blocked by a test ([ADR-002](docs/adr/ADR-002-time-and-calendar-semantics.md)).
- **No silent data loss.** Bad rows are kept and flagged with controlled reason codes. Every workflow is accounted for: population = eligible + excluded by reason, and a test enforces it.
- **Configuration, not hard-coding.** TAT definitions, the source-to-canonical event map, reason codes and scope rules are version-controlled seeds.
- **Tested.** On the demo, `dbt build` runs 112 nodes: models, seeds, generic, singular and unit tests. Pytest covers the pipeline end to end on synthetic fixtures with exact expected medians and P90s. CI runs on Linux and Windows with no secrets.

Demo result (illustrative, 100-patient open demo):

| TAT definition | Population | Eligible | Excluded | Median / P90 |
|---|---|---|---|---|
| ED length of stay | 222 stays | 222 | 0 | 350.5 / 943.2 min |
| Lab collection → first result available | 11,122 specimens | 9,202 | 1,269 point-of-care-like · 651 no result time | 66 / 173 min |

## Quick start (Windows, macOS or Linux)

Requirements: [uv](https://docs.astral.sh/uv/getting-started/installation/) and Git. uv installs Python 3.13 if needed. No credentials, Docker or database server are required.

```bash
git clone https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq.git
cd h-analyze-by-probesyq
uv sync                         # Python 3.13 + pinned dbt-core 1.12.8, dbt-duckdb 1.12.0, DuckDB 2.0.1
uv run h-analyze build          # download open demos → verify SHA-256 → DuckDB → dbt deps + build → reconcile
uv run pytest                   # Python + end-to-end fixture tests (+ demo checks once built)
```

| Command | What it does |
|---|---|
| `uv run h-analyze download` | Download the open demo files only (cached; verified against `data/source_manifest.yml`) |
| `uv run h-analyze verify` | Re-verify local files' checksums |
| `uv run h-analyze build [--target fixtures]` | Full rebuild of the demo (default) or synthetic-fixture warehouse |
| `uv run h-analyze dbt -- <args>` | Any dbt command against the warehouse, e.g. `-- debug`, `-- test --select staging`, `-- docs generate` |
| `uv run h-analyze reconcile` | Print source → staging and TAT population reconciliation |
| `uv run h-analyze check-leaks` | Repository data-leak guard (also runs in CI) |

The warehouse is written to `warehouse/h_analyze_demo.duckdb` (gitignored).

> **Windows + OneDrive tip:** sync clients can lock files inside `.venv`. If `uv sync` reports "Access is denied", put the environment outside the synced folder, e.g. `set UV_PROJECT_ENVIRONMENT=%LOCALAPPDATA%\h-analyze\.venv`.

## Tool versions

Python 3.13 · uv 0.13 · dbt-core 1.12.8 · dbt-duckdb 1.12.0 · DuckDB 2.0.1 · dbt_utils 1.4.2 · pytest 9.2.0 · ruff 0.17.8. Pinned in `uv.lock` and `analytics/dbt/package-lock.yml`. The reasoning, including why dbt v2 is deferred, is in [ADR-005](docs/adr/ADR-005-analytics-toolchain.md).

## Documentation

| Document | Contents |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Layers, build targets, repository layout, event model |
| [docs/metrics.md](docs/metrics.md) | Implemented TAT definitions, measures, reason codes, reconciliation |
| [docs/data-policy.md](docs/data-policy.md) | Open vs credentialed data handling, disclosure control, AI data rule |
| [docs/adr/](docs/adr/) | Architecture decisions ADR-001 to ADR-005 |
| [docs/dataset-selection.md](docs/dataset-selection.md) | Phase 1 dataset evaluation (v1.1) |
| [docs/master-blueprint.md](docs/master-blueprint.md) | Product blueprint (amended by the ADRs) |

## Data and attribution

The public build uses **only open data**, downloaded from PhysioNet at build time. No source data is stored in this repository. Test fixtures are synthetic.

> Contains information from [MIMIC-IV-ED Demo](https://doi.org/10.13026/jzz5-vs76) (v2.2) and [MIMIC-IV Clinical Database Demo](https://doi.org/10.13026/dp1f-ex47) (v2.2), which is made available here under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/).

Credentialed MIMIC data, when used in later phases, stays on the builder's machine under the PhysioNet Data Use Agreement. Only disclosure-controlled aggregates are ever published ([data policy](docs/data-policy.md)). H-Analyze is not clinical decision support and makes no clinical recommendations.

## Roadmap

1. ~~Blueprint and dataset selection~~
2. ~~**Repository and analytics foundation**~~ ← *you are here*
3. dbt modelling: dimensions, ED/lab facts, admission linkage, care units, stage durations
4. Governed metrics, semantic layer, marts, Python data-quality monitoring
5. Dashboard (FastAPI + React)
6. Evidence-grounded AI analytical assistant
7. Public no-login recruiter demo
8. Generalization: second dataset, uploads

## Ownership

H-Analyze is a ProbeSyQ product by Munyaradzi Chinorumba. The code is public for review and reproducibility. No open-source license has been granted; see [NOTICE.md](NOTICE.md).
