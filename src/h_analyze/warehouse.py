"""Build the DuckDB raw layer from verified source files.

Two build targets share one dbt project (ADR-001):

* ``demo``     - the open MIMIC demo files, downloaded and checksum-verified.
* ``fixtures`` - small hand-written synthetic files in data/fixtures/synthetic, used by
  tests and CI. They mimic the source column layout but contain no MIMIC rows.

Raw tables are loaded unchanged with every column as VARCHAR: typing, renaming and
null handling happen in dbt staging, so the raw layer stays an exact, auditable copy.
The credentialed full-data target is deliberately absent in Phase 2 (ADR-004).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import duckdb

from h_analyze import pipeline_status
from h_analyze.acquire import ChecksumError, local_path, sha256_of, verify_dataset
from h_analyze.manifest import Dataset, open_datasets
from h_analyze.paths import FIXTURES_DIR, REPO_ROOT, warehouse_path

TARGETS = {"demo": "open_demo", "fixtures": "synthetic_fixture"}


@dataclass(frozen=True)
class LoadedTable:
    dataset: str
    schema: str
    table: str
    source_file: str
    sha256: str
    rows: int


def _sql_str(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _display_path(path: Path) -> str:
    try:
        return path.resolve().relative_to(REPO_ROOT).as_posix()
    except ValueError:  # outside the repo (e.g. H_ANALYZE_RAW_DIR override)
        return path.name


def source_files(target: str, datasets: list[Dataset]) -> list[tuple[Dataset, str, Path, str]]:
    """(dataset, table, path, sha256) for every raw table of the target."""
    out = []
    for ds in datasets:
        if target == "demo":
            problems = verify_dataset(ds)
            if problems:
                raise ChecksumError("Demo files failed verification:\n  " + "\n  ".join(problems))
            for f in ds.tables:
                out.append((ds, f.table, local_path(ds, f), f.sha256))
        elif target == "fixtures":
            for f in ds.tables:
                path = FIXTURES_DIR / ds.key / f"{f.table}.csv"
                if not path.exists():
                    raise FileNotFoundError(f"Synthetic fixture missing: {path}")
                out.append((ds, f.table, path, sha256_of(path)))
        else:
            raise ValueError(f"Unknown target '{target}'. Phase 2 targets: {sorted(TARGETS)}")
    return out


def build_raw_layer(
    target: str,
    *,
    db_path: Path | None = None,
    log: Callable[[str], None] = print,
) -> list[LoadedTable]:
    """Recreate the DuckDB file for ``target`` from source files (idempotent, from scratch)."""
    if target not in TARGETS:
        raise ValueError(f"Unknown target '{target}'. Phase 2 targets: {sorted(TARGETS)}")
    db_path = db_path or warehouse_path(target)
    files = source_files(target, open_datasets())

    db_path.parent.mkdir(parents=True, exist_ok=True)
    for stale in (db_path, db_path.with_name(db_path.name + ".wal")):
        if stale.exists():
            stale.unlink()

    loaded: list[LoadedTable] = []
    con = duckdb.connect(str(db_path))
    try:
        con.execute("create schema if not exists raw_meta")
        con.execute(
            """
            create table raw_meta.load_log (
                dataset_key varchar, dataset_version varchar, access varchar,
                data_tier varchar, raw_schema varchar, raw_table varchar,
                source_file varchar, source_sha256 varchar, row_count bigint,
                loaded_at timestamp
            )
            """
        )
        # Pipeline-run metadata, filled by h_analyze.pipeline_status after `dbt build`
        # and read by the mart_pipeline_status model. Created empty so dbt can always
        # resolve the sources.
        con.execute(pipeline_status.NODE_RESULTS_DDL)
        con.execute(pipeline_status.RELATION_METRICS_DDL)
        for ds, table, path, sha in files:
            con.execute(f"create schema if not exists {ds.raw_schema}")
            shown = _display_path(path)
            con.execute(
                f"""
                create table {ds.raw_schema}.{table} as
                select
                    *,
                    {_sql_str(ds.key)}          as _source_dataset,
                    {_sql_str(ds.version)}      as _source_version,
                    {_sql_str(TARGETS[target])} as _data_tier,
                    {_sql_str(shown)}           as _source_file,
                    {_sql_str(sha)}             as _source_sha256,
                    current_timestamp           as _loaded_at
                from read_csv(
                    {_sql_str(path.as_posix())},
                    header = true, all_varchar = true, auto_detect = true
                )
                """
            )
            rows = con.execute(f"select count(*) from {ds.raw_schema}.{table}").fetchone()[0]
            con.execute(
                "insert into raw_meta.load_log values (?, ?, ?, ?, ?, ?, ?, ?, ?, current_timestamp)",
                [ds.key, ds.version, ds.access, TARGETS[target], ds.raw_schema, table, shown,
                 sha, rows],
            )
            loaded.append(LoadedTable(ds.key, ds.raw_schema, table, shown, sha, rows))
            log(f"  loaded {ds.raw_schema}.{table:<12} {rows:>8} rows  <- {shown}")
    finally:
        con.close()
    return loaded
