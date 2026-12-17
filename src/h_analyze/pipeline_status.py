"""Collect pipeline-run metadata for the ``mart_pipeline_status`` model.

After the main ``dbt build`` the CLI calls :func:`collect`. It reads dbt's own artifacts
(``target/manifest.json`` and ``target/run_results.json``) and the warehouse, then
writes two tables in ``raw_meta``:

* ``dbt_node_results``  one row per executed node (model, seed, test, unit test) with
  its status. Tests are linked to the node they test: generic tests to their attached
  node, singular tests and unit tests to every model they read.
* ``relation_metrics``  one row per relation (source table, seed, model) with its row
  count, the summed row count of its direct parents and, where the relation has an
  ``is_tat_eligible`` column, eligible and excluded rows.

The CLI then builds ``mart_pipeline_status`` from these tables. Only metadata and
counts are written: no data rows leave the warehouse.
"""

from __future__ import annotations

import json
from pathlib import Path

import duckdb

from h_analyze.paths import DBT_PROJECT_DIR

PROJECT = "h_analyze"
STATUS_MODEL = "mart_pipeline_status"

NODE_RESULTS_DDL = """
create table if not exists raw_meta.dbt_node_results (
    unique_id varchar, node_name varchar, resource_type varchar, status varchar,
    failures bigint, tested_node varchar, dbt_invocation_id varchar,
    run_completed_at timestamp
)
"""

RELATION_METRICS_DDL = """
create table if not exists raw_meta.relation_metrics (
    node_unique_id varchar, node_name varchar, resource_type varchar, layer varchar,
    materialization varchar, relation_name varchar, row_count bigint,
    input_row_count bigint, n_parent_relations integer, eligible_rows bigint,
    excluded_rows bigint
)
"""


def _layer(node: dict) -> str:
    if node["resource_type"] == "seed":
        return "config"
    if node["resource_type"] == "source":
        return "raw"
    parts = node.get("fqn", [])[1:-1]  # [project, folder..., name]
    if parts[:1] == ["marts"] and len(parts) > 1:
        return parts[1]
    return parts[0] if parts else "unknown"


def _relation_nodes(manifest: dict) -> dict[str, dict]:
    nodes = {
        uid: n for uid, n in manifest["nodes"].items()
        if n["resource_type"] in ("model", "seed") and n["package_name"] == PROJECT
        and n["name"] != STATUS_MODEL
    }
    nodes.update({
        uid: s for uid, s in manifest["sources"].items() if s["package_name"] == PROJECT
        and s["schema"] != "raw_meta"
    })
    return nodes


def _relation_name(node: dict) -> str:
    if node["resource_type"] == "source":
        return f"{node['schema']}.{node['identifier']}"
    return f"{node['schema']}.{node.get('alias') or node['name']}"


def _tested_nodes(uid: str, manifest: dict) -> list[str]:
    node = manifest["nodes"].get(uid) or manifest.get("unit_tests", {}).get(uid) or {}
    if node.get("attached_node"):
        return [node["attached_node"]]
    deps = node.get("depends_on", {}).get("nodes", [])
    models = [d for d in deps if d.startswith(("model.", "seed.", "source."))]
    return models or [None]


def collect(db_path: Path, target_dir: Path | None = None) -> tuple[int, int]:
    """Write raw_meta.dbt_node_results and raw_meta.relation_metrics. Returns row counts."""
    target_dir = target_dir or DBT_PROJECT_DIR / "target"
    manifest = json.loads((target_dir / "manifest.json").read_text(encoding="utf-8"))
    run_results = json.loads((target_dir / "run_results.json").read_text(encoding="utf-8"))
    invocation = run_results["metadata"].get("invocation_id")
    completed = run_results["metadata"].get("generated_at")

    result_rows = []
    for r in run_results["results"]:
        uid = r["unique_id"]
        rtype = uid.split(".")[0]
        tested = _tested_nodes(uid, manifest) if rtype in ("test", "unit_test") else [None]
        for t in tested:
            result_rows.append([uid, uid.split(".")[-1] if rtype != "test" else
                                manifest["nodes"].get(uid, {}).get("name", uid), rtype,
                                r["status"], r.get("failures"), t, invocation, completed])

    nodes = _relation_nodes(manifest)
    con = duckdb.connect(str(db_path))
    try:
        con.execute(NODE_RESULTS_DDL)
        con.execute(RELATION_METRICS_DDL)
        counts: dict[str, int] = {}
        eligibility: dict[str, tuple[int | None, int | None]] = {}
        for uid, node in nodes.items():
            rel = _relation_name(node)
            counts[uid] = con.execute(f"select count(*) from {rel}").fetchall()[0][0]
            schema, table = rel.split(".")
            has_flag = con.execute(
                "select count(*) from information_schema.columns where table_schema = ? "
                "and table_name = ? and column_name = 'is_tat_eligible'", [schema, table]
            ).fetchall()[0][0]
            if has_flag:
                eligibility[uid] = tuple(con.execute(
                    f"select count(*) filter (where is_tat_eligible), "
                    f"count(*) filter (where not is_tat_eligible) from {rel}"
                ).fetchall()[0])
        metric_rows = []
        for uid, node in nodes.items():
            parents = [p for p in node.get("depends_on", {}).get("nodes", []) if p in counts]
            eligible, excluded = eligibility.get(uid, (None, None))
            metric_rows.append([
                uid, node["name"], node["resource_type"], _layer(node),
                node.get("config", {}).get("materialized") if node["resource_type"] == "model"
                else node["resource_type"],
                _relation_name(node), counts[uid],
                sum(counts[p] for p in parents) if parents else None, len(parents),
                eligible, excluded,
            ])
        con.execute("delete from raw_meta.dbt_node_results")
        con.execute("delete from raw_meta.relation_metrics")
        if result_rows:
            con.executemany(
                "insert into raw_meta.dbt_node_results values (?, ?, ?, ?, ?, ?, ?, ?)",
                result_rows)
        con.executemany(
            "insert into raw_meta.relation_metrics values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            metric_rows)
    finally:
        con.close()
    return len(result_rows), len(metric_rows)
