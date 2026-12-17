"""`h-analyze` command line: one Windows-friendly entry point for the whole pipeline.

    uv run h-analyze download            # open demo files -> data/raw (checksum-verified)
    uv run h-analyze verify              # re-verify local demo files
    uv run h-analyze build               # download + verify + raw load + dbt build (demo)
    uv run h-analyze build --target fixtures   # same pipeline on synthetic fixtures
    uv run h-analyze dbt --target demo -- test --select staging
    uv run h-analyze reconcile           # source -> staging -> workflows -> facts trace
    uv run h-analyze docs                # generate dbt docs locally (not deployed)
    uv run h-analyze check-leaks         # repository data-leak guard
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

from h_analyze import acquire, leakguard, pipeline_status, warehouse
from h_analyze.manifest import load_manifest, open_datasets
from h_analyze.paths import DBT_PROJECT_DIR, warehouse_path


def _dbt_executable() -> str:
    exe = shutil.which("dbt", path=str(Path(sys.executable).parent)) or shutil.which("dbt")
    if not exe:
        raise SystemExit("dbt executable not found. Run `uv sync` first.")
    return exe


def run_dbt(target: str, args: list[str]) -> int:
    env = os.environ.copy()
    env["H_ANALYZE_DUCKDB_PATH"] = str(warehouse_path(target))
    env.setdefault("DBT_SEND_ANONYMOUS_USAGE_STATS", "false")
    cmd = [_dbt_executable(), *args, "--project-dir", str(DBT_PROJECT_DIR),
           "--profiles-dir", str(DBT_PROJECT_DIR), "--target", target]
    print(f"$ dbt {' '.join(args)} --target {target}", flush=True)
    return subprocess.run(cmd, env=env, check=False).returncode


def cmd_download(ns: argparse.Namespace) -> int:
    manifest = load_manifest()
    if ns.dataset:
        ds = manifest[ns.dataset]
        if not ds.is_open:
            raise acquire.CredentialedDataError(
                f"{ds.key} is credentialed and is never downloaded by H-Analyze (ADR-004)."
            )
        targets = [ds]
    else:
        targets = open_datasets(manifest)
    for ds in targets:
        print(f"{ds.title} v{ds.version} [{ds.access}, {ds.license_name}]")
        acquire.download_dataset(ds, force=ns.force)
    print("All open demo files downloaded and SHA-256 verified.")
    return 0


def cmd_verify(_: argparse.Namespace) -> int:
    problems = [p for ds in open_datasets() for p in acquire.verify_dataset(ds)]
    for p in problems:
        print(f"FAIL {p}")
    if not problems:
        print("All open demo files present and SHA-256 verified.")
    return 1 if problems else 0


def cmd_load(ns: argparse.Namespace) -> int:
    print(f"Building raw layer for target '{ns.target}' -> {warehouse_path(ns.target)}")
    warehouse.build_raw_layer(ns.target)
    return 0


def cmd_build(ns: argparse.Namespace) -> int:
    if ns.target == "demo" and not ns.skip_download:
        cmd_download(argparse.Namespace(dataset=None, force=False))
    cmd_load(ns)
    status_model = pipeline_status.STATUS_MODEL
    for step in (["deps"], ["build", "--exclude", status_model]):
        rc = run_dbt(ns.target, step)
        if rc != 0:
            return rc
    n_results, n_relations = pipeline_status.collect(warehouse_path(ns.target))
    print(f"Collected pipeline status: {n_results} node results, {n_relations} relations.")
    rc = run_dbt(ns.target, ["build", "--select", status_model])
    if rc != 0:
        return rc
    return cmd_reconcile(ns)


def cmd_dbt(ns: argparse.Namespace) -> int:
    args = ns.dbt_args[1:] if ns.dbt_args[:1] == ["--"] else ns.dbt_args
    return run_dbt(ns.target, args or ["debug"])


def _print_rows(con, title: str, sql: str, fmt) -> None:
    print(f"\n{title}")
    for row in con.execute(sql).fetchall():
        print("  " + fmt(row))


def cmd_reconcile(ns: argparse.Namespace) -> int:
    import duckdb

    db = warehouse_path(ns.target)
    if not db.exists():
        raise SystemExit(f"No warehouse at {db}. Run `h-analyze build --target {ns.target}`.")
    con = duckdb.connect(str(db), read_only=True)
    try:
        _print_rows(
            con, "1. Source -> staging (every raw row reaches staging)",
            "select source_table, raw_rows, staged_rows, rows_lost, quality_flagged_rows "
            "from main_ops.ops_source_reconciliation order by source_table",
            lambda r: f"{r[0]:<24} raw={r[1]:>8} staged={r[2]:>8} lost={r[3]} flagged={r[4]}",
        )
        rows = con.execute(
            "select tat_definition_code, "
            "max(row_count) filter (where step_code = 'source_rows'), "
            "max(row_count) filter (where step_code = 'staged_rows'), "
            "max(row_count) filter (where step_code = 'workflow_instances'), "
            "max(row_count) filter (where step_code = 'out_of_population'), "
            "max(row_count) filter (where step_code = 'in_population'), "
            "max(row_count) filter (where step_code = 'excluded'), "
            "max(row_count) filter (where step_code = 'eligible') "
            "from main_ops.ops_tat_population_funnel group by 1 order by 1"
        ).fetchall()
        print("\n2. Funnel per TAT definition "
              "(source rows -> staged -> workflows -> population -> excluded / eligible)")
        print(f"  {'definition':<36} {'source':>7} {'staged':>7} {'wflows':>7} "
              f"{'out_pop':>7} {'in_pop':>7} {'excl':>7} {'elig':>7}")
        for r in rows:
            print(f"  {r[0]:<36} " + " ".join(f"{v:>7}" for v in r[1:]))
        _print_rows(
            con, "3. Exclusions by reason (population = eligible + excluded)",
            "select tat_definition_code, outcome, exclusion_reason, row_count, "
            "round(100 * share_of_population, 2) "
            "from main_ops.ops_tat_reconciliation order by 1, 2, 3 nulls first",
            lambda r: f"{r[0]:<36} {r[1]:<9} {(r[2] or ''):<24} {r[3]:>8} ({r[4]}%)",
        )
        _print_rows(
            con, "4. Fact grain checks (every entity reaches its fact)",
            "select 'fct_ed_visits', (select count(*) from main_core.fct_ed_visits), "
            "(select count(*) from main_staging.stg_mimic_ed__edstays) union all "
            "select 'fct_lab_specimens', (select count(*) from main_core.fct_lab_specimens), "
            "(select count(distinct specimen_id) from main_staging.stg_mimic_hosp__labevents) "
            "union all select 'fct_lab_results', "
            "(select count(*) from main_core.fct_lab_results), "
            "(select count(*) from main_staging.stg_mimic_hosp__labevents)",
            lambda r: f"{r[0]:<24} fact={r[1]:>8} expected={r[2]:>8} "
                      f"{'OK' if r[1] == r[2] else 'MISMATCH'}",
        )
        _print_rows(
            con, "5. Data-quality flags (flagged / base; nothing removed)",
            "select reason_code, scope_code, flagged_rows, base_rows "
            "from main_ops.ops_data_quality_flags where reason_kind in "
            "('quality_flag', 'attribution') order by 1, 2",
            lambda r: f"{r[0]:<34} {r[1]:<36} {r[2]:>7} / {r[3]}",
        )
    finally:
        con.close()
    return 0


def cmd_docs(ns: argparse.Namespace) -> int:
    """Generate dbt docs (catalog + static page) locally under analytics/dbt/target."""
    if not warehouse_path(ns.target).exists():
        raise SystemExit(f"Build the warehouse first: `h-analyze build --target {ns.target}`.")
    rc = run_dbt(ns.target, ["docs", "generate", "--static"])
    if rc == 0:
        print(f"Docs written to {DBT_PROJECT_DIR / 'target'} (index.html, static_index.html). "
              "Not deployed: open locally or run `h-analyze dbt -- docs serve`.")
    return rc


def cmd_check_leaks(_: argparse.Namespace) -> int:
    return leakguard.main()


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="h-analyze", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="command", required=True)

    d = sub.add_parser("download", help="download + verify the OPEN demo files")
    d.add_argument("--dataset", help="one manifest dataset key (default: all open datasets)")
    d.add_argument("--force", action="store_true", help="re-download even if cached")
    d.set_defaults(func=cmd_download)

    sub.add_parser("verify", help="re-verify local demo checksums").set_defaults(func=cmd_verify)

    targets = sorted(warehouse.TARGETS)
    lo = sub.add_parser("load", help="rebuild the DuckDB raw layer from source files")
    lo.add_argument("--target", choices=targets, default="demo")
    lo.set_defaults(func=cmd_load)

    b = sub.add_parser("build", help="full rebuild: (download) + raw load + dbt deps/build")
    b.add_argument("--target", choices=targets, default="demo")
    b.add_argument("--skip-download", action="store_true")
    b.set_defaults(func=cmd_build)

    t = sub.add_parser("dbt", help="run any dbt command against a target's warehouse")
    t.add_argument("--target", choices=targets, default="demo")
    t.add_argument("dbt_args", nargs=argparse.REMAINDER)
    t.set_defaults(func=cmd_dbt)

    r = sub.add_parser("reconcile", help="print the row reconciliation report")
    r.add_argument("--target", choices=targets, default="demo")
    r.set_defaults(func=cmd_reconcile)

    dc = sub.add_parser("docs", help="generate dbt docs locally (never deployed)")
    dc.add_argument("--target", choices=targets, default="demo")
    dc.set_defaults(func=cmd_docs)

    sub.add_parser("check-leaks", help="repository data-leak guard").set_defaults(
        func=cmd_check_leaks)
    return p


def main(argv: list[str] | None = None) -> int:
    ns = build_parser().parse_args(argv)
    try:
        return ns.func(ns)
    except (acquire.ChecksumError, acquire.CredentialedDataError, FileNotFoundError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
