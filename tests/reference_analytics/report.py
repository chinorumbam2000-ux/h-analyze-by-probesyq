"""Write the build's analytical_assurance.json from the assurance suites' own results.

Inputs (generated/assurance/, written by the test suites of the same build):
  reference_golden_lab.json, reference_golden_ed.json   Python reference = hand-derived truth
  published_fixtures.json [, published_demo.json]       published engine = reference
  workspace_golden.json                                  workspace = hand-derived truth; CSV = XLSX = Parquet
  workspace_results.json, vectors.json                   workspace = reference on seeded datasets

Exits 1 (and writes status "failed") when an input is missing or any comparison failed, so a
build cannot publish an assurance claim its own tests did not earn. Usage:

  uv run python tests/reference_analytics/report.py \
      --out web/dist/data/analytical_assurance.json --require-demo
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
IN = ROOT / "generated" / "assurance"
CONTRACT = ROOT / "analytics" / "assurance" / "statistical-contract.yml"


def _load(name: str, problems: list[str]) -> dict | None:
    path = IN / f"{name}.json"
    if not path.exists():
        problems.append(f"missing {path.relative_to(ROOT).as_posix()} (run the assurance suites first)")
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def _commit() -> str | None:
    # The Pages workflow builds H_ANALYZE_SHA (the commit CI verified), which can differ from GITHUB_SHA.
    sha = os.environ.get("H_ANALYZE_SHA") or os.environ.get("GITHUB_SHA")
    if sha:
        return sha
    try:
        out = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=True
        )
        return out.stdout.strip() or None
    except (OSError, subprocess.CalledProcessError):
        return None


def build(require_demo: bool) -> tuple[dict, list[str]]:
    problems: list[str] = []
    contract = yaml.safe_load(CONTRACT.read_text(encoding="utf-8"))
    golden = {n: _load(f"reference_golden_{n}", problems) for n in ("lab", "ed")}
    pub = {"fixtures": _load("published_fixtures", problems)}
    demo_path = IN / "published_demo.json"
    if require_demo or demo_path.exists():
        pub["demo"] = _load("published_demo", problems)
    ws_golden = _load("workspace_golden", problems)
    ws = _load("workspace_results", problems)
    vectors_meta = None
    vpath = IN / "vectors.json"
    if vpath.exists():
        v = json.loads(vpath.read_text(encoding="utf-8"))
        vectors_meta = {
            "count": v["count"],
            "base_seed": v["base_seed"],
            "oracle_version": v["oracle_version"],
        }
        kinds = [c["workflow"] for c in v["cases"]]
        vectors_meta["lab"] = kinds.count("lab")
        vectors_meta["ed"] = kinds.count("ed")
    else:
        problems.append("missing generated/assurance/vectors.json")

    failures = 0
    for name, g in golden.items():
        if g and g.get("status") != "passed":
            problems.append(f"reference golden {name} did not pass")
    for s in pub.values():
        if s:
            failures += s["failures"]
    if ws_golden and len(ws_golden["checks"]) != ws_golden["expected_checks"]:
        problems.append(
            f"workspace golden checks: {len(ws_golden['checks'])} of {ws_golden['expected_checks']} passed"
        )
    if ws:
        failures += ws["failures"] + ws["interpretation"]["failures"]
        if ws["invariants"]["failed"]:
            problems.append(f"{ws['invariants']['failed']} invariant violations")
        if ws["contract_version"] != contract["contract_version"]:
            problems.append("workspace results were produced under another contract version")
        if vectors_meta and ws["datasets"] != vectors_meta["count"]:
            problems.append("workspace results do not cover every generated dataset")
    if failures:
        problems.append(f"{failures} failed comparisons")

    families: dict[str, float] = {}
    by_engine: dict[str, dict[str, float]] = {}
    for name, s in pub.items():
        if s:
            by_engine[f"published:{name}"] = s["max_abs_difference"]
    if ws:
        by_engine["workspace:randomized"] = ws["max_abs_difference"]
    for diffs in by_engine.values():
        for fam, d in diffs.items():
            families[fam] = max(families.get(fam, 0.0), d)

    golden_values = sum(g["values_checked"] for g in golden.values() if g)
    comparisons = {
        "reference_vs_hand_derived": golden_values,
        "workspace_vs_hand_derived": sum(c["assertions"] for c in ws_golden["checks"]) if ws_golden else 0,
        "published_vs_reference": sum(s["comparisons"] for s in pub.values() if s),
        "workspace_vs_reference": ws["comparisons"] if ws else 0,
        "interpretation_vs_reference": ws["interpretation"]["comparisons"] if ws else 0,
    }
    comparisons["total"] = sum(comparisons.values())
    status = "passed" if not problems else "failed"
    label = "Passed" if status == "passed" else "Failed"
    doc = {
        "format": "h-analyze-analytical-assurance",
        "status": status,
        "public_wording": {
            "calculation_verification": f"Calculation verification: {label}",
            "analytical_checks": f"Analytical checks: {label}",
        },
        "contract_version": contract["contract_version"],
        "build": {"commit": _commit(), "generated_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")},
        "standard": " ".join(str(contract["standard"]).split()),
        "calculations_tested": [s["key"] for s in contract["statistics"]],
        "quantile_definition": "continuous (type 7, h = p x (n - 1)); equals DuckDB quantile_cont",
        "engines_compared": [
            {
                "engine": "Published pipeline (Python, dbt, DuckDB governed engine)",
                "compared_with": "independent reference implementation (Python standard library)",
                "warehouses": [n for n, s in pub.items() if s],
                "requests": sum(s["requests"] for s in pub.values() if s),
            },
            {
                "engine": "Healthcare Data Workspace (TypeScript, DuckDB-Wasm)",
                "compared_with": "independent reference implementation and hand-derived golden values",
                "datasets": ws["datasets"] if ws else 0,
            },
        ],
        "fixtures": [
            {"file": g["fixture"], "values_checked_by_reference": g["values_checked"]}
            for g in golden.values()
            if g
        ],
        "format_equivalence": [c["check"] for c in ws_golden["checks"] if c["check"].startswith("format")]
        if ws_golden
        else [],
        "randomized_datasets": {**(vectors_meta or {}), "rows": ws["rows"] if ws else None},
        "comparisons": comparisons,
        "failed_comparisons": failures,
        "max_abs_difference": families,
        "max_abs_difference_by_engine": by_engine,
        "tolerance": contract["tolerance"],
        "invariants": {
            "checked": ws["invariants"]["checked"] if ws else 0,
            "failed": ws["invariants"]["failed"] if ws else None,
        },
        "interpretation": {
            "comparisons": comparisons["interpretation_vs_reference"],
            "failures": ws["interpretation"]["failures"] if ws else None,
            "checks": (
                "direction, highest and lowest group, values, upper tail, largest stage, executive "
                "findings, reliability level and inputs, evidence tracing of every number"
            ),
        },
        "problems": problems,
    }
    return doc, problems


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--require-demo", action="store_true", help="fail if the demo warehouse was not verified")
    args = ap.parse_args(argv)
    doc, problems = build(args.require_demo)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(doc, indent=1), encoding="utf-8")
    print(
        f"{doc['public_wording']['analytical_checks']} - {doc['comparisons']['total']:,} comparisons, "
        f"{doc['failed_comparisons']} failed -> {args.out}"
    )
    for p in problems:
        print(f"  problem: {p}", file=sys.stderr)
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
