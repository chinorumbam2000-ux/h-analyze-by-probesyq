"""Shared pytest fixtures.

The fixture warehouse is built once per session into a temporary directory by the real
CLI (`h-analyze build --target fixtures`), so the end-to-end tests exercise exactly the
pipeline a user runs: raw load -> dbt deps -> dbt build (models + data tests + unit tests)
-> pipeline-status collection -> dbt build of mart_pipeline_status.

Statuses of the MAIN build are read from raw_meta.dbt_node_results (written by the
collector), because the final `dbt build --select mart_pipeline_status` overwrites
target/run_results.json; that last file is kept as ``status_run_results``.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import duckdb
import pytest

from h_analyze import cli
from h_analyze.paths import DBT_PROJECT_DIR, warehouse_path


@pytest.fixture(scope="session")
def fixture_build(tmp_path_factory: pytest.TempPathFactory) -> dict:
    wh_dir = tmp_path_factory.mktemp("warehouse")
    previous = os.environ.get("H_ANALYZE_WAREHOUSE_DIR")
    os.environ["H_ANALYZE_WAREHOUSE_DIR"] = str(wh_dir)
    try:
        rc = cli.main(["build", "--target", "fixtures"])
        db = warehouse_path("fixtures")
        status_run = json.loads((DBT_PROJECT_DIR / "target" / "run_results.json").read_text())
    finally:
        if previous is None:
            os.environ.pop("H_ANALYZE_WAREHOUSE_DIR", None)
        else:
            os.environ["H_ANALYZE_WAREHOUSE_DIR"] = previous
    assert rc == 0, "fixture pipeline build failed (see dbt output above)"
    con = duckdb.connect(str(db), read_only=True)
    try:
        node_results = con.execute(
            "select distinct unique_id, node_name, resource_type, status "
            "from raw_meta.dbt_node_results"
        ).fetchall()
    finally:
        con.close()
    return {"db": db, "node_results": node_results, "status_run_results": status_run}


@pytest.fixture()
def fixture_db(fixture_build: dict):
    con = duckdb.connect(str(fixture_build["db"]), read_only=True)
    yield con
    con.close()


@pytest.fixture()
def demo_db():
    db: Path = warehouse_path("demo")
    if not db.exists():
        pytest.skip("demo warehouse not built (run `h-analyze build`)")
    con = duckdb.connect(str(db), read_only=True)
    yield con
    con.close()
