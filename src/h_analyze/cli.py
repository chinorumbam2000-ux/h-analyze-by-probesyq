"""`h-analyze` command line: one Windows-friendly entry point for the whole pipeline.

    uv run h-analyze download            # open demo files -> data/raw (checksum-verified)
    uv run h-analyze verify              # re-verify local demo files
    uv run h-analyze build               # download + verify + raw load + dbt build (demo)
    uv run h-analyze build --target fixtures   # same pipeline on synthetic fixtures
    uv run h-analyze dbt --target demo -- test --select staging
    uv run h-analyze reconcile           # source -> staging -> workflows -> facts trace
    uv run h-analyze docs                # generate dbt docs locally (not deployed)
    uv run h-analyze check-leaks         # repository data-leak guard

Governed analytics layer (ADR-007):
    uv run h-analyze metrics list        # governed metrics and dimensions
    uv run h-analyze metrics validate    # registry checks (+ warehouse checks if built)
    uv run h-analyze metrics docs        # regenerate registry-derived doc sections
    uv run h-analyze query --metric tat_median_minutes \\
        --tat-definition LAB_COLLECT_TO_FIRST_RESULT --by lab_priority
    uv run h-analyze product executive_overview --public
    uv run h-analyze export-dashboard    # public JSON snapshot -> generated/dashboard (gitignored)
    uv run h-analyze scan-public web/dist  # independent public-safety scan of a snapshot or site
    uv run h-analyze build-info --junit pytest.xml --junit web/vitest.xml --out build_info.json
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from h_analyze import acquire, leakguard, pipeline_status, warehouse
from h_analyze.manifest import load_manifest, open_datasets
from h_analyze.paths import DBT_PROJECT_DIR, GENERATED_DIR, warehouse_path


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


# ----------------------------------------------------------------------------- analytics layer
def _engine(target: str):
    from h_analyze.analytics.engine import AnalyticsEngine

    return AnalyticsEngine(warehouse_path(target))


def cmd_metrics(ns: argparse.Namespace) -> int:
    from h_analyze.analytics import docgen
    from h_analyze.analytics.registry import load_registry

    reg = load_registry()  # raises RegistryError listing every static problem
    if ns.action == "list":
        if ns.json:
            print(json.dumps({
                "metrics": {m.key: {"display_name": m.display_name, "type": m.type, "source": m.source,
                                    "unit": m.unit, "description": m.description}
                            for m in reg.metrics.values()},
                "dimensions": {d.key: {"label": d.label, "sources": sorted(d.columns)}
                               for d in reg.dimensions.values()},
                "products": [p["key"] for p in reg.products]}, indent=1))
            return 0
        for src in reg.sources.values():
            ms = reg.metrics_for_source(src.key)
            param = f"  (requires --{src.parameter.name.replace('_', '-')})" if src.parameter else ""
            print(f"\n{src.relation}{param}")
            for m in ms:
                print(f"  {m.key:<32} {m.type:<12} {m.unit:<10} {m.display_name}")
        print("\nDimensions")
        for d in reg.dimensions.values():
            print(f"  {d.key:<24} {d.label:<28} {', '.join(sorted(d.columns))}")
        print("\nProducts: " + ", ".join(p["key"] for p in reg.products))
        return 0
    if ns.action == "validate":
        n_visuals = sum(len(p["visuals"]) for p in reg.products)
        print(f"Registry OK (static): {len(reg.metrics)} metrics, {len(reg.dimensions)} dimensions, "
              f"{len(reg.products)} products, {n_visuals} visuals.")
        stale = docgen.stale_docs(reg)
        for path in stale:
            print(f"STALE generated doc section: {path.name} (run `h-analyze metrics docs`)")
        from h_analyze.analytics.ask import ask_problems, load_ask, load_golden

        ask_issues = ask_problems(load_ask(), reg, load_golden())
        for prob in ask_issues:
            print(f"FAIL ask: {prob}")
        rc = 1 if stale or ask_issues else 0
        db = warehouse_path(ns.target)
        if not db.exists():
            print(f"Warehouse checks skipped: no {ns.target} warehouse (run `h-analyze build`).")
            return rc
        from h_analyze.analytics.validate import warehouse_problems

        with _engine(ns.target) as eng:
            problems = warehouse_problems(eng)
            tier = eng.data_tier()["code"]
        for prob in problems:
            print(f"FAIL {prob}")
        if not problems:
            print(f"Registry OK against the {ns.target} warehouse ({tier}): relations, columns, "
                  "lookups, declared values, targets and every product request.")
        return 1 if problems else rc
    # docs
    if ns.check:
        stale = docgen.stale_docs(reg)
        for path in stale:
            print(f"STALE {path}")
        print("Generated doc sections are up to date." if not stale else "Run `h-analyze metrics docs`.")
        return 1 if stale else 0
    changed = docgen.write_docs(reg)
    if changed:
        print("Updated: " + ", ".join(p.name for p in changed))
    else:
        print("Generated doc sections up to date.")
    return 0


def cmd_ask(ns: argparse.Namespace) -> int:
    """Ask H-Analyze intent registry (analytics/ask/): validate against the governed layer, or list."""
    from h_analyze.analytics.ask import ask_problems, load_ask, load_golden
    from h_analyze.analytics.registry import load_registry

    reg = load_registry()
    ask = load_ask()
    golden = load_golden()
    if ns.action == "list":
        classes = ask["classes"]
        for intent in ask["intents"]:
            src = intent.get("source") or {}
            where = f"{src['product']}/{src['visual']}" if src else "documentation"
            print(f"  {intent['key']:<28} {classes.get(intent['class'], intent['class']):<26} {where}")
        print(f"{len(ask['intents'])} intents, {len(golden)} golden question cases")
        return 0
    problems = ask_problems(ask, reg, golden)
    for p in problems:
        print(f"FAIL ask: {p}")
    if not problems:
        n_analytic = sum(1 for i in ask["intents"] if i.get("template") != "knowledge")
        print(f"Ask registry OK: {len(ask['intents'])} intents ({n_analytic} bound to published visuals), "
              f"{len(ask['lexicon']['concepts'])} concepts, {len(golden)} golden question cases.")
    return 1 if problems else 0


def _parse_filter(text: str) -> tuple[str, list[str]]:
    if "=" not in text:
        raise SystemExit(f"--filter expects DIMENSION=VALUE[,VALUE...], got {text!r}")
    key, values = text.split("=", 1)
    return key.strip(), [v.strip() for v in values.split(",") if v.strip()]


def _request_from_args(ns: argparse.Namespace) -> dict:
    if ns.request:
        source = Path(ns.request)
        return json.loads(source.read_text(encoding="utf-8") if source.exists() else ns.request)
    req: dict = {"metrics": ns.metric or []}
    if ns.tat_definition:
        req["tat_definition"] = ns.tat_definition
    if ns.pathway:
        req["pathway"] = ns.pathway
    if ns.by:
        req["dimensions"] = ns.by
    if ns.filter:
        req["filters"] = dict(_parse_filter(f) for f in ns.filter)
    if ns.compare_to_target:
        req["compare_to_target"] = True
    if ns.order_by:
        by, _, direction = ns.order_by.partition(":")
        req["order_by"] = {"by": by, "direction": direction or "desc"}
    if ns.limit is not None:
        req["limit"] = ns.limit
    if ns.public:
        req["audience"] = "public"
    return req


def _print_result(res: dict) -> None:
    print(f"[{res['data_tier']['label']}]  query {res['query_id']}")
    if res.get("definition"):
        d = res["definition"]
        print(f"{d['display_name']} ({d['code']})")
    for f in res["filters_applied"]:
        print(f"  filter {f['dimension']}: {', '.join(v['label'] for v in f['values'])}")
    dims = [d["key"] for d in res["dimensions"]]
    metrics = [m["key"] for m in res["metrics"]]
    header = [*(d["label"] for d in res["dimensions"]), *(m["display_name"] for m in res["metrics"])]
    table = []
    rows = res["rows"] + ([res["totals"]] if res["totals"] and dims else [])
    for i, row in enumerate(rows):
        is_total = dims and i == len(rows) - 1 and res["totals"] is not None
        cells = ["All" if is_total else row["dimensions"][k]["label"] for k in dims]
        for m in metrics:
            c = row["values"][m]
            text = c["display"]
            shows_n = c["n"] is not None and c["status"] != "suppressed"
            if shows_n and not text.endswith(f"{c['n']:,}"):
                text += f" (n={c['n']:,})"
            if c["status"] == "below_display_min_n":
                text += " *"
            t = (row.get("target") or {}).get(m)
            if t and t["status"]:
                text += f" [{t['status_label']}]"
            cells.append(text)
        table.append(cells)
    widths = [max(len(str(x)) for x in col) for col in zip(header, *table, strict=False)]
    print("  " + "  ".join(h.ljust(w) for h, w in zip(header, widths, strict=False)))
    for cells in table:
        print("  " + "  ".join(str(c).ljust(w) for c, w in zip(cells, widths, strict=False)))
    qc = res["quality_context"]
    if qc.get("available"):
        print(f"  quality: population {qc['population']['display']}, eligible {qc['eligible']['display']}, "
              f"excluded {qc['excluded']['display']} ({qc['exclusion_rate']['display']}), "
              f"flagged-but-kept {qc['flagged_eligible']['display']}")
    if any(c["status"] == "below_display_min_n" for r in res["rows"] for c in r["values"].values()):
        print("  * below the metric's display minimum n: unstable, shown for developers only")
    print(f"  {len(res['limitations'])} limitations attached (use --json to see them).")


def cmd_query(ns: argparse.Namespace) -> int:
    from h_analyze.analytics.engine import describe_sql
    from h_analyze.analytics.errors import AnalyticsError
    from h_analyze.analytics.evidence import evidence_from_result

    try:
        req = _request_from_args(ns)
        with _engine(ns.target) as eng:
            if ns.show_sql:
                cq = eng.compile(req)
                print(describe_sql(cq))
                print(f"-- parameters: {cq.params}")
            res = eng.query(req)
    except AnalyticsError as exc:
        if ns.json:
            print(json.dumps(exc.to_dict(), indent=1))
        else:
            print(f"REJECTED [{exc.code}] {exc.message}", file=sys.stderr)
        return 2
    if ns.evidence:
        print(json.dumps(evidence_from_result(res), indent=1))
    elif ns.json:
        print(json.dumps(res, indent=1))
    else:
        _print_result(res)
    return 0


def cmd_product(ns: argparse.Namespace) -> int:
    from h_analyze.analytics.errors import AnalyticsError
    from h_analyze.analytics.products import run_product

    try:
        with _engine(ns.target) as eng:
            prod = run_product(eng, ns.key, "public" if ns.public else "internal")
    except AnalyticsError as exc:
        print(f"REJECTED [{exc.code}] {exc.message}", file=sys.stderr)
        return 2
    if ns.json:
        print(json.dumps(prod, indent=1))
        return 0
    print(f"{prod['title']}  [{prod['data_tier']['label']}]  audience={prod['audience']}")
    for v in prod["visuals"]:
        print(f"\n== {v['title']}  ({v['visual']})\n   Q: {v['question']}")
        for run in v.get("series") or [{"label": None, "result": v["result"]}]:
            if run["label"]:
                print(f"   -- {run['label']}")
            _print_result(run["result"])
    return 0


def cmd_export_dashboard(ns: argparse.Namespace) -> int:
    from h_analyze.analytics.errors import AnalyticsError
    from h_analyze.analytics.export import export_dashboard

    out = Path(ns.out).resolve()
    try:
        manifest = export_dashboard(warehouse_path(ns.target), out)
    except AnalyticsError as exc:
        print(f"REFUSED [{exc.code}] {exc.message}", file=sys.stderr)
        return 2
    total = sum(f["bytes"] for f in manifest["files"].values())
    print(f"Public snapshot written to {out}")
    print(f"  tier: {manifest['data_tier']['label']}")
    print(f"  {len(manifest['files']) + 1} files, {total:,} bytes")
    print(f"  products: {', '.join(manifest['products'])}")
    print(f"  disclosure: {manifest['disclosure']['rule']}")
    audit = manifest["disclosure"]["audit"]
    print(f"  audit {audit['result']}: {audit['withheld_cells']:,} of {audit['patient_derived_cells']:,} "
          f"patient-derived cells withheld ({audit['withheld_primary']:,} primary, "
          f"{audit['withheld_complementary']:,} complementary), {audit['audit_rounds']} rounds")
    print("  Generated artefact: gitignored, never committed.")
    return 0


def cmd_scan_public(ns: argparse.Namespace) -> int:
    """Independent public-safety scan (ADR-008) of a snapshot directory or a built site."""
    from h_analyze.analytics.safety import scan_directory, warehouse_entity_ids

    root = Path(ns.path).resolve()
    if not root.is_dir():
        print(f"Not a directory: {root}", file=sys.stderr)
        return 2
    ids: set[int] = set()
    db = warehouse_path(ns.target)
    if db.exists():
        import duckdb

        with duckdb.connect(str(db), read_only=True) as con:
            ids = warehouse_entity_ids(con)
    elif ns.require_ids:
        print(f"Warehouse {db} not found; entity-id comparison is required.", file=sys.stderr)
        return 2
    problems, n = scan_directory(root, id_values=ids)
    print(f"Scanned {n} files under {root} ({len(ids):,} warehouse entity ids compared)")
    for prob in problems[:50]:
        print(f"  PROBLEM {prob}")
    if problems:
        print(f"FAILED: {len(problems)} public-safety problem(s).", file=sys.stderr)
        return 1
    print("OK: no identifiers, timestamps, clinical values, small cells or recoverable withheld cells.")
    return 0


def _junit_counts(path: Path) -> dict[str, int]:
    import xml.etree.ElementTree as ET

    root = ET.parse(path).getroot()
    suites = [root] if root.tag == "testsuite" else root.findall("testsuite")
    t = {k: sum(int(s.get(k, 0) or 0) for s in suites) for k in ("tests", "failures", "errors", "skipped")}
    t["passed"] = t["tests"] - t["failures"] - t["errors"] - t["skipped"]
    return t


def cmd_build_info(ns: argparse.Namespace) -> int:
    """Write build facts for the dashboard's technical-proof panel from real test reports."""
    import datetime as dt

    info: dict[str, object] = {
        "built_at": dt.datetime.now(dt.UTC).replace(microsecond=0).isoformat(),
        "commit": (os.environ.get("H_ANALYZE_SHA") or os.environ.get("GITHUB_SHA") or "")[:12] or None,
        "workflow_run": os.environ.get("GITHUB_RUN_ID") or None,
        "test_suites": {},
    }
    for spec in ns.junit or []:
        name, _, file = spec.partition("=")
        path = Path(file)
        if not path.exists():
            print(f"Test report not found: {path}", file=sys.stderr)
            return 2
        info["test_suites"][name] = _junit_counts(path)  # type: ignore[index]
    out = Path(ns.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(info, indent=1) + "\n", encoding="utf-8")
    print(f"Build info written to {out}: {info['test_suites']}")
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

    dc = sub.add_parser("docs", help="generate dbt docs locally (never deployed)")
    dc.add_argument("--target", choices=targets, default="demo")
    dc.set_defaults(func=cmd_docs)

    mt = sub.add_parser("metrics", help="governed metric registry: list | validate | docs")
    mt.add_argument("action", choices=["list", "validate", "docs"])
    mt.add_argument("--target", choices=targets, default="demo", help="warehouse for validate")
    mt.add_argument("--json", action="store_true", help="list as JSON")
    mt.add_argument("--check", action="store_true", help="docs: fail if generated sections are stale")
    mt.set_defaults(func=cmd_metrics)

    ak = sub.add_parser("ask", help="Ask H-Analyze intent registry: validate | list")
    ak.add_argument("action", choices=["validate", "list"])
    ak.set_defaults(func=cmd_ask)

    q = sub.add_parser("query", help="run one governed metric request (no SQL accepted)")
    q.add_argument("--target", choices=targets, default="demo")
    q.add_argument("--metric", action="append", help="metric key (repeatable)")
    q.add_argument("--tat-definition", help="TAT definition code (TAT metrics)")
    q.add_argument("--pathway", help="workflow pathway code (stage metrics)")
    q.add_argument("--by", action="append", help="dimension key to group by (repeatable, max 2)")
    q.add_argument("--filter", action="append", help="DIMENSION=VALUE[,VALUE] (repeatable)")
    q.add_argument("--compare-to-target", action="store_true")
    q.add_argument("--order-by", help="METRIC_OR_DIMENSION[:asc|desc]")
    q.add_argument("--limit", type=int)
    q.add_argument("--public", action="store_true", help="apply the public small-cell policy")
    q.add_argument("--request", help="request as a JSON string or a path to a JSON file")
    q.add_argument("--json", action="store_true", help="print the full result contract")
    q.add_argument("--evidence", action="store_true", help="print evidence objects (AI-ready)")
    q.add_argument("--show-sql", action="store_true", help="print the compiled, parameterized SQL")
    q.set_defaults(func=cmd_query)

    pr = sub.add_parser("product", help="compute one dashboard data product")
    pr.add_argument("key")
    pr.add_argument("--target", choices=targets, default="demo")
    pr.add_argument("--public", action="store_true")
    pr.add_argument("--json", action="store_true")
    pr.set_defaults(func=cmd_product)

    ex = sub.add_parser("export-dashboard", help="write the public static JSON snapshot (gitignored)")
    ex.add_argument("--target", choices=targets, default="demo")
    ex.add_argument("--out", default=str(GENERATED_DIR / "dashboard"))
    ex.set_defaults(func=cmd_export_dashboard)

    sp = sub.add_parser("scan-public", help="public-safety scan of a snapshot or built site (ADR-008)")
    sp.add_argument("path")
    sp.add_argument("--target", choices=targets, default="demo",
                    help="warehouse whose entity ids must not appear (default: demo)")
    sp.add_argument("--require-ids", action="store_true", help="fail if that warehouse is absent")
    sp.set_defaults(func=cmd_scan_public)

    bi = sub.add_parser("build-info", help="write test counts for the dashboard from JUnit reports")
    bi.add_argument("--junit", action="append", metavar="NAME=FILE",
                    help="a JUnit XML report, e.g. python=pytest.xml (repeatable)")
    bi.add_argument("--out", required=True)
    bi.set_defaults(func=cmd_build_info)

    sub.add_parser("check-leaks", help="repository data-leak guard").set_defaults(
        func=cmd_check_leaks)
    return p


def main(argv: list[str] | None = None) -> int:
    from h_analyze.analytics.errors import AnalyticsError, RegistryError

    for stream in (sys.stdout, sys.stderr):  # tier labels contain non-ASCII ("·")
        if hasattr(stream, "reconfigure") and (stream.encoding or "").lower() != "utf-8":
            stream.reconfigure(encoding="utf-8", errors="replace")
    ns = build_parser().parse_args(argv)
    try:
        return ns.func(ns)
    except acquire.UpstreamDownloadError as exc:
        # A network/upstream failure after bounded retries: not an application failure.
        print(f"UPSTREAM DOWNLOAD FAILURE (not an H-Analyze error): {exc}", file=sys.stderr)
        if os.environ.get("GITHUB_ACTIONS") == "true":
            print(f"::error title=Upstream download failed::{exc}", file=sys.stderr)
        return 3
    except (acquire.ChecksumError, acquire.CredentialedDataError, FileNotFoundError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    except AnalyticsError as exc:
        print(f"REJECTED [{exc.code}] {exc.message}", file=sys.stderr)
        return 2
    except RegistryError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
