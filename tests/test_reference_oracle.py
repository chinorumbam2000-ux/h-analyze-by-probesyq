"""The independent reference implementation (ADR-012, statistical contract v1.0.0).

1. Quantile convention: exact hand values for the edge cases of the contract, and agreement
   with DuckDB quantile_cont (the convention both production engines use).
2. Golden files: the reference model reproduces every hand-derived expectation.
3. Determinism of the seeded generator and invariants of the reference results.
"""

from __future__ import annotations

import json
from pathlib import Path

import duckdb
import pytest
from reference_analytics import oracle as o
from reference_analytics.generator import dataset
from reference_analytics.record import write_summary
from reference_analytics.workspace_model import (
    ReferenceWorkspace,
    bottleneck_facts,
    comparison_facts,
    reliability_level,
)

ROOT = Path(__file__).resolve().parents[1]
GOLDEN = ROOT / "analytics" / "assurance" / "golden"

# (values, p, expected) — hand-computed with h = p (n - 1).
QUANTILE_CASES = [
    ([42.0], 0.5, 42.0),  # one value: every quantile is that value
    ([42.0], 0.9, 42.0),
    ([10.0, 20.0], 0.5, 15.0),  # two values: h = 0.5
    ([10.0, 20.0], 0.9, 19.0),  # h = 0.9
    ([10.0, 20.0], 0.1, 11.0),
    ([7.0, 1.0, 3.0], 0.5, 3.0),  # odd n, unsorted input
    ([7.0, 1.0, 3.0], 0.9, 6.2),  # h = 1.8 -> 3 + 0.8 x 4
    ([1.0, 2.0, 3.0, 4.0], 0.5, 2.5),  # even n: mean of the two middle values
    ([1.0, 2.0, 3.0, 4.0], 0.25, 1.75),  # h = 0.75
    ([1.0, 2.0, 3.0, 4.0], 0.75, 3.25),
    ([5.0, 5.0, 5.0, 5.0, 5.0], 0.9, 5.0),  # repeated values
    ([5.0, 5.0, 5.0, 9.0], 0.5, 5.0),
    ([5.0, 5.0, 5.0, 9.0], 0.9, 7.8),  # h = 2.7 -> 5 + 0.7 x 4
    ([10.0, 11.0, 12.0, 13.0, 10000.0], 0.5, 12.0),  # extreme outlier leaves the median alone
    ([10.0, 11.0, 12.0, 13.0, 10000.0], 0.9, 6005.2),  # h = 3.6 -> 13 + 0.6 x 9987
    ([None, 4.0, None, 2.0, 6.0], 0.5, 4.0),  # nulls are not observations
    ([None, None], 0.5, None),  # no observation -> null
    ([], 0.9, None),
]


@pytest.mark.parametrize(("values", "p", "expected"), QUANTILE_CASES)
def test_quantile_matches_hand_computation(values, p, expected):
    got = o.quantile(values, p)
    assert got == pytest.approx(expected) if expected is not None else got is None


@pytest.mark.parametrize(("values", "p", "expected"), QUANTILE_CASES)
def test_quantile_convention_equals_duckdb_quantile_cont(values, p, expected):
    """Both production engines use DuckDB quantile_cont; the convention must be the same."""
    con = duckdb.connect()
    con.execute("create table t (v double)")
    if values:
        con.executemany("insert into t values (?)", [[v] for v in values])
    got = con.execute(f"select quantile_cont(v, {p}) from t").fetchone()[0]
    con.close()
    assert o.close(got, o.quantile(values, p))


def test_median_is_the_half_quantile_and_mean_is_direct():
    xs = [3.0, 1.0, 4.0, 1.0, 5.0, 9.0]
    assert o.median(xs) == o.quantile(xs, 0.5) == 3.5
    assert o.mean(xs) == pytest.approx(23 / 6)
    assert o.mean([]) is None and o.minimum([]) is None and o.maximum([None]) is None


def test_target_rules_and_differences():
    assert o.within_target_share([10, 20, 30, 40], 30) == 0.75  # at the threshold counts as within
    assert o.workspace_target_status(30, 30) == "within_target"
    assert o.workspace_target_status(30.01, 30) == "outside_target"
    assert o.published_target_status(55, 60, 90) == "approaching_target"
    assert o.published_target_status(54, 60, 90) == "within_target"
    assert o.published_target_status(10, None, 90) == "no_target"
    assert o.percentage_difference(150, 100) == 50.0
    assert o.percentage_difference(5, 0) is None  # never a percentage of a zero reference
    assert o.absolute_difference(150, 100) == 50


def test_ranking_ties_break_by_n_then_label():
    groups = [
        {"label": "B", "n": 20, "median": 50.0},
        {"label": "A", "n": 20, "median": 50.0},
        {"label": "C", "n": 40, "median": 50.0},
        {"label": "D", "n": 5, "median": 99.0},
    ]
    assert [g["label"] for g in o.rank_groups(groups, "median", 10)] == ["C", "A", "B"]  # D: below min n


@pytest.mark.parametrize("name", ["lab", "ed"])
def test_reference_model_reproduces_hand_derived_golden_values(name):
    exp = json.loads((GOLDEN / f"{name}_golden.expected.json").read_text(encoding="utf-8"))
    text = (ROOT / exp["file"]).read_text(encoding="utf-8")
    ref = ReferenceWorkspace(text, exp["workflow"], exp["mapping"], exp["targets"])
    assert ref.quality() == exp["quality"]
    facts = {m["key"]: m for m in ref.metric_facts()}
    assert set(facts) == set(exp["metrics"])
    for key, want in exp["metrics"].items():
        assert {k: facts[key][k] for k in want} == want, key
    order = lambda r: (r["code"], r["metric"] or "")  # noqa: E731
    assert sorted(ref.reasons(), key=order) == sorted(exp["reasons"], key=order)
    for metric, want in exp["totals"].items():
        got = ref.stats(metric)
        for k, x in want.items():
            assert o.close(got[k], x), (metric, k, got[k], x)
    for metric, dims in exp["groups"].items():
        for dim, groups in dims.items():
            got = {g["value"]: g for g in ref.groups(metric, dim)}
            for value, want in groups.items():
                for k, x in want.items():
                    assert o.close(got[value][k], x), (dim, value, k)
    st = ref.stages()
    assert st["completePaths"] == exp["stages"]["completePaths"]
    for s in st["stages"]:
        for k, x in exp["stages"]["stages"][s["metric"]].items():
            assert o.close(s[k], x), (s["metric"], k)
    assert (bottleneck_facts(st) is not None) == exp["bottleneck_named"]
    checked = (
        len(exp["quality"])
        + sum(len(v) for v in exp["metrics"].values())
        + len(exp["reasons"])
        + sum(len(v) for v in exp["totals"].values())
        + sum(len(w) for dims in exp["groups"].values() for g in dims.values() for w in g.values())
        + 1
        + sum(len(v) for v in exp["stages"]["stages"].values())
        + 1
    )
    summary = {"fixture": exp["file"], "values_checked": checked, "status": "passed"}
    write_summary(f"reference_golden_{name}", summary)


def test_generator_is_deterministic():
    assert dataset(20261223)["csv"] == dataset(20261223)["csv"]
    assert dataset(20261223)["csv"] != dataset(20261225)["csv"]


@pytest.mark.parametrize("seed", range(20261223, 20261223 + 24))
def test_reference_invariants_on_random_datasets(seed):
    ds = dataset(seed)
    ref = ReferenceWorkspace(ds["csv"], ds["workflow"], ds["mapping"], ds["targets"])
    q = ref.quality()
    assert q["ready"] + q["flagged"] + q["excluded"] == q["sourceRows"]
    for m in ref.metric_facts():
        s = ref.stats(m["key"])
        assert s["n"] == m["eligible"] <= m["population"]
        if s["n"]:
            chain = [s["min"], s["p10"], s["p25"], s["median"], s["p75"], s["p90"], s["max"]]
            assert all(a <= b + 1e-9 for a, b in zip(chain, chain[1:], strict=False))
            assert s["min"] - 1e-9 <= s["mean"] <= s["max"] + 1e-9
            if "within_target_share" in s:
                assert 0 <= s["within_target_share"] <= 1
        for d in ref.dims:
            assert sum(g["n"] for g in ref.groups(m["key"], d)) == s["n"]  # groups are mutually exclusive
    st = ref.stages()
    if st and st["stages"]:
        assert abs(sum(x["share"] for x in st["stages"]) - 1) < 1e-9


def test_comparison_and_reliability_rules():
    groups = [
        {"value": "A", "n": 30, "median": 100.0},
        {"value": "B", "n": 30, "median": 103.0},
        {"value": "__none__", "n": 99, "median": 500.0},
    ]
    f = comparison_facts(groups)
    assert f["high"] == "B" and f["direction"] == "similar"  # 3% < 5%; "not recorded" never named
    groups[1]["median"] = 150.0
    assert comparison_facts(groups)["direction"] == "higher"
    assert (
        comparison_facts([{"value": "A", "n": 5, "median": 1.0}, {"value": "B", "n": 50, "median": 2.0}])
        is None
    )
    base = {
        "eligible_n": 500,
        "exclusion_rate": 0.01,
        "missing_timestamp_rate": 0.0,
        "duplicate_rate": 0.0,
        "chronology_invalid_rate": 0.0,
        "unresolved_mapping": 0,
    }
    assert reliability_level(base) == "strong"
    assert reliability_level({**base, "eligible_n": 99}) == "moderate"
    assert reliability_level({**base, "exclusion_rate": 0.30}) == "limited"
    assert reliability_level({**base, "duplicate_rate": None}) == "strong"  # not assessed: no downgrade
