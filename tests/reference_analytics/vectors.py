"""Write the differential-test vectors: seeded datasets + reference expectations (ADR-012).

    uv run python tests/reference_analytics/vectors.py                 # CI size
    uv run python tests/reference_analytics/vectors.py --stress        # larger local suite

The workspace's Vitest suite (web/tests/unit/workspace/assurance.differential.test.ts) loads
each dataset through the real workspace pipeline on DuckDB-Wasm and compares every result with
the expectations written here. The vectors are generated (never committed): same seeds, same file.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests"))

from reference_analytics import oracle  # noqa: E402
from reference_analytics.generator import dataset  # noqa: E402
from reference_analytics.workspace_model import (  # noqa: E402
    NONE,
    ReferenceWorkspace,
    bottleneck_facts,
    comparison_facts,
    distribution_facts,
    executive_selection,
)

BASE_SEED = 20261223
CI_COUNT = 60
STRESS_COUNT = 600


def expectations(ds: dict) -> dict:
    ref = ReferenceWorkspace(ds["csv"], ds["workflow"], ds["mapping"], ds["targets"])
    p = ref.primary
    metrics = ref.metric_facts()
    dims = ref.dims
    groups = {p: {d: ref.groups(p, d) for d in [*dims, "hour_of_day"]}}
    second = next((m["key"] for m in metrics if not m["primary"]), None)
    if second and dims:
        groups[second] = {dims[0]: ref.groups(second, dims[0])}
    filtered = []
    stages_filtered = []
    dimvals = ref.dimension_values()
    if dims:
        values = [v["value"] for v in dimvals[dims[0]] if v["value"] != NONE][:2]
        for v in values:
            f = (dims[0], v)
            entry = {
                "metric": p,
                "filter": {"dimension": f[0], "value": f[1]},
                "totals": ref.stats(p, f),
                "groups": {},
            }
            if len(dims) > 1:
                entry["groups"][dims[1]] = ref.groups(p, dims[1], f)
            filtered.append(entry)
        if values:
            stages_filtered.append(
                {
                    "filter": {"dimension": dims[0], "value": values[0]},
                    "stages": ref.stages((dims[0], values[0])),
                }
            )
    st = ref.stages()
    return {
        "quality": ref.quality(),
        "reasons": ref.reasons(),
        "metrics": metrics,
        "dimensions": dimvals,
        "totals": {m["key"]: ref.stats(m["key"]) for m in metrics},
        "groups": groups,
        "filtered": filtered,
        "stages": st,
        "stages_filtered": stages_filtered,
        "reliability": ref.reliability(),
        "interpretation": {
            "comparisons": {d: comparison_facts(ref.groups(p, d)) for d in dims},
            "distribution": distribution_facts(ref.stats(p)),
            "bottleneck": bottleneck_facts(st),
            "executive": executive_selection(ref),
        },
    }


def contract() -> dict:
    import yaml

    doc = yaml.safe_load(
        (ROOT / "analytics" / "assurance" / "statistical-contract.yml").read_text(encoding="utf-8")
    )
    return {
        k: doc[k]
        for k in (
            "contract_version",
            "tolerance",
            "display_rules",
            "complete_path",
            "reliability",
            "interpretation",
        )
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=str(ROOT / "generated" / "assurance" / "vectors.json"))
    ap.add_argument("--count", type=int, default=CI_COUNT)
    ap.add_argument("--stress", action="store_true", help=f"{STRESS_COUNT} datasets")
    ap.add_argument("--seed", type=int, default=BASE_SEED)
    ns = ap.parse_args(argv)
    count = STRESS_COUNT if ns.stress else ns.count
    cases = []
    for i in range(count):
        seed = ns.seed + i
        ds = dataset(seed)
        cases.append({"id": f"{ds['workflow']}-{seed}", "seed": seed, **ds, "expected": expectations(ds)})
    out = Path(ns.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    doc = {
        "format": "h-analyze-assurance-vectors",
        "contract": contract(),
        "oracle_version": oracle.CONTRACT_VERSION,
        "base_seed": ns.seed,
        "count": count,
        "cases": cases,
    }
    out.write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
    rows = sum(c["expected"]["quality"]["sourceRows"] for c in cases)
    print(f"Wrote {count} seeded datasets ({rows:,} rows) with reference expectations to {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
