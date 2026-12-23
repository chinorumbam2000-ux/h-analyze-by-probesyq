"""The statistical contract is the single source of the calculation rules (ADR-012).

A methodology change must change the contract, its version, the ADR and every engine and
reference constant together; these tests fail when one of them drifts.
"""

from __future__ import annotations

import re
from pathlib import Path

import yaml
from reference_analytics import oracle
from reference_analytics import workspace_model as wm

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = yaml.safe_load((ROOT / "analytics/assurance/statistical-contract.yml").read_text(encoding="utf-8"))
METRICS = {
    m["key"]: m
    for m in yaml.safe_load((ROOT / "analytics/metrics/metrics.yml").read_text(encoding="utf-8"))["metrics"]
}
TS_CONTRACT = (ROOT / "web/src/interpret/contract.ts").read_text(encoding="utf-8")
TS_ANALYTICS = (ROOT / "web/src/workspace/analytics.ts").read_text(encoding="utf-8")


def test_contract_version_is_the_same_everywhere():
    v = CONTRACT["contract_version"]
    assert re.fullmatch(r"\d+\.\d+\.\d+", v)
    assert oracle.CONTRACT_VERSION == v
    assert f'CONTRACT_VERSION = "{v}"' in TS_CONTRACT
    assert v in (ROOT / "docs/adr/ADR-012-analytical-assurance-and-interpretation.md").read_text(
        encoding="utf-8"
    )
    assert v in (ROOT / "docs/assurance.md").read_text(encoding="utf-8")


def test_quantile_definition_is_continuous_interpolation():
    q = CONTRACT["quantile"]
    assert "type 7" in q["method"] and "quantile_cont" in q["engine_equivalent"]
    assert "h = p x (n - 1)" in q["definition"]
    assert all(m.get("quantile") is not None for m in METRICS.values() if m.get("aggregation") == "quantile")
    assert "quantile_cont(minutes, 0.5)" in TS_ANALYTICS  # workspace engine
    engine = (ROOT / "src/h_analyze/analytics/engine.py").read_text(encoding="utf-8")
    assert (
        "quantile_cont(" in engine and "quantile_disc" not in engine and "quantile_disc" not in TS_ANALYTICS
    )


def test_display_minimums_match_the_published_registry_and_the_workspace():
    mins = CONTRACT["display_rules"]["min_n_display"]
    for stat, key in {
        "median": "tat_median_minutes",
        "mean": "tat_mean_minutes",
        "p25": "tat_p25_minutes",
        "p75": "tat_p75_minutes",
        "p10": "tat_p10_minutes",
        "p90": "tat_p90_minutes",
    }.items():
        assert METRICS[key]["min_n_display"] == mins[stat], key
    assert "MIN_N = { median: 10, mean: 10, quartile: 10, tail: 30 }" in TS_ANALYTICS
    assert mins["median"] == 10 and mins["p90"] == 30
    assert wm.MIN_N == mins


def test_reference_constants_equal_the_contract():
    assert wm.RELIABILITY_RULES == CONTRACT["reliability"]["rules"]
    assert wm.GROUP_RELIABILITY == CONTRACT["reliability"]["group"]
    assert wm.MIN_COMPLETE_PATHS == CONTRACT["complete_path"]["min_complete_paths_for_bottleneck"]
    i = CONTRACT["interpretation"]
    assert wm.SIMILAR_BELOW == i["similar_relative_difference_below"]
    assert wm.MEANINGFUL_FROM == i["meaningful_relative_difference_from"]
    assert wm.UPPER_TAIL_FROM == i["upper_tail_ratio_from"]
    assert wm.MATERIAL_EXCLUSION_FROM == i["material_quality"]["exclusion_rate_from"]
    assert wm.MATERIAL_FLAGGED_FROM == i["material_quality"]["flagged_rate_from"]
    assert oracle.ABS_TOL == CONTRACT["tolerance"]["absolute"]
    assert oracle.REL_TOL == CONTRACT["tolerance"]["relative"]


def test_every_published_metric_named_by_the_contract_exists():
    for s in CONTRACT["statistics"]:
        for key in s.get("published", []):
            if "." not in key:
                assert key in METRICS, key


def test_public_wording_never_overclaims():
    banned = ["certified accurate", "100% accurate", "clinically validated", "guaranteed accuracy"]
    # The one file that lists the forbidden phrases (the contract's forbidden_words) is exempt.
    definition = ROOT / "web/src/interpret/contract.ts"
    for path in [*(ROOT / "web/src").rglob("*.ts*"), ROOT / "README.md", *(ROOT / "docs").rglob("*.md")]:
        if path == definition:
            continue
        text = path.read_text(encoding="utf-8").lower()
        for phrase in banned:
            for m in re.finditer(re.escape(phrase), text):
                window = text[max(0, m.start() - 80) : m.end() + 10]
                assert any(w in window for w in ("never", "not ", "no ", "avoid", "banned", "forbidden")), (
                    path,
                    phrase,
                )
