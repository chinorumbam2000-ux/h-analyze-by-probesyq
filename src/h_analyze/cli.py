"""`h-analyze` command line: one Windows-friendly entry point for the whole pipeline.

    uv run h-analyze download            # open demo files -> data/raw (checksum-verified)
    uv run h-analyze verify              # re-verify local demo files
    uv run h-analyze build               # download + verify + raw load + dbt build (demo)
    uv run h-analyze build --target fixtures   # same pipeline on synthetic fixtures
    uv run h-analyze dbt --target demo -- test --select staging
    uv run h-analyze reconcile           # row reconciliation report from the warehouse
    uv run h-analyze check-leaks         # repository data-leak guard
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

from h_analyze import acquire, leakguard, warehouse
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
    for step in (["deps"], ["build"]):
        rc = run_dbt(ns.target, step)
        if rc != 0:
            return rc
    return cmd_reconcile(ns)


def cmd_dbt(ns: argparse.Namespace) -> int:
    args = ns.dbt_args[1:] if ns.dbt_args[:1] == ["--"] else ns.dbt_args
    return run_dbt(ns.target, args or ["debug"])


def cmd_reconcile(ns: argparse.Namespace) -> int:
    import duckdb

    db = warehouse_path(ns.target)
    if not db.exists():
        raise SystemExit(f"No warehouse at {db}. Run `h-analyze build --target {ns.target}`.")
    con = duckdb.connect(str(db), read_only=True)
    try:
        print("\nSource -> staging reconciliation")
        for row in con.execute(
            "select source_table, raw_rows, staged_rows, rows_lost, quality_flagged_rows "
            "from main_ops.ops_source_reconciliation order by source_table"
        ).fetchall():
            print(f"  {row[0]:<28} raw={row[1]:>8} staged={row[2]:>8} lost={row[3]} "
                  f"flagged={row[4]}")
        print("\nTAT population reconciliation (population = eligible + excluded)")
        for row in con.execute(
            "select tat_definition_code, outcome, exclusion_reason, row_count, "
            "round(100 * share_of_population, 2) "
            "from main_ops.ops_tat_reconciliation order by 1, 2, 3 nulls first"
        ).fetchall():
            reason = row[2] or ""
            print(f"  {row[0]:<30} {row[1]:<10} {reason:<26} {row[3]:>8} ({row[4]}%)")
    finally:
        con.close()
    return 0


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
