"""Governed analytics layer on the open MIMIC demo (skipped when the demo warehouse is absent).

The demo files are pinned by SHA-256, so the documented Phase 3 values (docs/metrics.md §9)
must come out of the governed engine unchanged.
"""

from __future__ import annotations

import json

import pytest

from h_analyze.analytics.engine import AnalyticsEngine
from h_analyze.analytics.export import FORBIDDEN_KEYS, export_dashboard
from h_analyze.analytics.validate import warehouse_problems
from h_analyze.paths import warehouse_path

pytestmark = pytest.mark.demo


@pytest.fixture(scope="module")
def demo_engine():
    db = warehouse_path("demo")
    if not db.exists():
        pytest.skip("demo warehouse not built (run `h-analyze build`)")
    eng = AnalyticsEngine(db)
    yield eng
    eng.close()


def test_registry_valid_on_demo(demo_engine):
    assert warehouse_problems(demo_engine) == []
    assert demo_engine.data_tier()["label"] == "Open MIMIC demo · illustrative sample"


def test_demo_lab_first_result_by_priority_with_targets(demo_engine):
    r = demo_engine.query(
        {
            "metrics": ["tat_median_minutes", "tat_p90_minutes", "tat_within_target_rate"],
            "tat_definition": "LAB_COLLECT_TO_FIRST_RESULT",
            "dimensions": ["lab_priority"],
            "compare_to_target": True,
        }
    )
    by = {row["dimensions"]["lab_priority"]["value"]: row for row in r["rows"]}
    assert by["STAT"]["values"]["tat_median_minutes"]["value"] == 59.0
    assert by["STAT"]["values"]["tat_p90_minutes"]["value"] == 119.0
    assert by["ROUTINE"]["values"]["tat_median_minutes"]["value"] == 79.0
    assert round(by["STAT"]["values"]["tat_within_target_rate"]["value"], 3) == 0.525
    assert round(by["ROUTINE"]["values"]["tat_within_target_rate"]["value"], 3) == 0.871
    assert by["STAT"]["target"]["tat_median_minutes"]["status"] == "approaching_target"  # 59 in (54, 60]
    assert r["totals"]["values"]["tat_median_minutes"]["value"] == 66.0
    assert r["quality_context"]["excluded"]["value"] == 1920


def test_demo_ed_los(demo_engine):
    r = demo_engine.query(
        {
            "metrics": ["tat_median_minutes", "tat_p90_minutes", "tat_within_target_rate"],
            "tat_definition": "ED_ARRIVAL_TO_DEPARTURE",
            "compare_to_target": True,
        }
    )
    v = r["rows"][0]["values"]
    assert (v["tat_median_minutes"]["value"], v["tat_p90_minutes"]["value"]) == (350.5, 943.2)
    assert round(v["tat_within_target_rate"]["value"], 3) == 0.514


def test_demo_stage_shares(demo_engine):
    r = demo_engine.query(
        {
            "metrics": ["stage_share_of_path_time"],
            "pathway": "ED_ADMITTED_PATHWAY",
            "dimensions": ["workflow_stage"],
        }
    )
    shares = [round(row["values"]["stage_share_of_path_time"]["value"], 3) for row in r["rows"]]
    assert shares == [0.811, 0.189]


def test_demo_public_export_is_aggregate_only(tmp_path):
    db = warehouse_path("demo")
    if not db.exists():
        pytest.skip("demo warehouse not built")
    manifest = export_dashboard(db, tmp_path / "dashboard")
    assert manifest["data_tier"]["code"] == "open_demo"
    for name in manifest["files"]:
        text = (tmp_path / "dashboard" / name).read_text(encoding="utf-8")
        doc = json.loads(text)
        stack = [doc]
        while stack:
            node = stack.pop()
            if isinstance(node, dict):
                assert not (set(node) & FORBIDDEN_KEYS), name
                stack.extend(node.values())
            elif isinstance(node, list):
                stack.extend(node)
