# ADR-005: Analytics toolchain and versions

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-17 |
| Amends | Master Blueprint §5 (repository structure), §13 (tooling) |

## Context

Phase 2 needs a reproducible, Windows-friendly analytics-engineering environment: no Docker, no cloud and no secrets. While this ADR was being written, the dbt CLI reported that **dbt v2** (a Rust engine, first released 2026-09-14) is now the default for new installations. dbt Labs' documentation lists DuckDB among the v2 adapters but gives it no maturity label. It also says v2 replaces Python adapter packages with built-in ADBC drivers, which the DuckDB project says are downloaded and cached on first run. dbt Core **v1.12** (released 2026-07-16) is in active support until **2027-07-15** (docs.getdbt.com, checked 2026-12-17).

## Decision

| Tool | Version | Why |
|---|---|---|
| Python | 3.13 (`.python-version`; supports ≥3.12, <3.14) | Current stable line, supported by every pinned package |
| uv | 0.13.x (`uv.lock`) | One lockfile, fast installs, can provision Python; the blueprint's choice |
| dbt-core | **1.12.8** | Mature v1 line, in active support until 2027-07-15; identical behaviour locally and in CI |
| dbt-duckdb | **1.12.0** | The Python DuckDB adapter for dbt v1, pinned with the rest of the lockfile |
| DuckDB | **2.0.1** | Current release, compatible with dbt-duckdb 1.12 (its `md` extra pins 2.0.1) |
| dbt_utils | **1.4.2** (`package-lock.yml`) | Surrogate keys, grain tests, range tests |
| PyYAML | 6.0.5 | Reads the source manifest |
| pytest / ruff | 9.2.0 / 0.17.8 (dev) | Python tests and lint |

- **Stay on dbt Core v1.12 for the MVP.** Migrating to dbt v2 is a separate, later ADR. Reasons:
  - v2's DuckDB maturity is unstated.
  - Its runtime driver download weakens the "everything pinned in one lockfile" property.
  - v1.12 is supported past the MVP timeline.

  Before migrating: run `dbt parse --use-v2-parser` (suggested by dbt Labs) and evaluate `dbt-autofix`.
- **One CLI** (`h-analyze`, a console script) replaces `make`, which is not native on Windows. It orchestrates download → verify → raw load → `dbt deps` → `dbt build` → reconciliation.
- **Not introduced in Phase 2:** React, FastAPI, LLM SDKs, visualization libraries, orchestration (Airflow etc.), cloud warehouses, Docker, SQLFluff, pre-commit hooks.
- **Repository layout:**
  - `analytics/dbt/` for the dbt project, `src/h_analyze/` for the Python package, `data/` for the manifest and fixtures. These replace the blueprint's `dbt/`, `ingestion/` and `quality/`.
  - Future `api/` and `web/` folders arrive with Phases 5–6.

## Consequences

- DuckDB 2.0 changed its Python API: relation objects no longer have `fetchone()`. The project uses `connection.execute(...).fetchall()`.
- dbt generic tests use the 1.10+ `arguments:` syntax, so the project is ready for v2 parsing.
- Version bumps go through `uv lock --upgrade-package` plus a green CI run, described in the PR.
