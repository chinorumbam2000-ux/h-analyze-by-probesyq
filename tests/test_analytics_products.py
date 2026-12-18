"""Dashboard data products, the public export and the analytics CLI (fixture warehouse)."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from h_analyze import cli
from h_analyze.analytics.engine import AnalyticsEngine
from h_analyze.analytics.errors import AnalyticsError
from h_analyze.analytics.export import FORBIDDEN_KEYS, export_dashboard
from h_analyze.analytics.products import product_problems, run_product
from h_analyze.analytics.validate import warehouse_problems


@pytest.fixture(scope="module")
def engine(fixture_build):
    eng = AnalyticsEngine(fixture_build["db"])
    yield eng
    eng.close()


@pytest.fixture()
def fixture_env(fixture_build, monkeypatch):
    monkeypatch.setenv("H_ANALYZE_WAREHOUSE_DIR", str(Path(fixture_build["db"]).parent))


def test_registry_is_valid_against_the_warehouse(engine):
    assert warehouse_problems(engine) == []
    assert product_problems(engine) == []


@pytest.mark.parametrize("audience", ["internal", "public"])
def test_every_product_runs(engine, audience):
    for p in engine.registry.products:
        prod = run_product(engine, p["key"], audience)
        assert prod["data_tier"]["code"] == "synthetic_fixture"
        assert len(prod["visuals"]) == len(p["visuals"])
        for v in prod["visuals"]:
            results = [s["result"] for s in v["series"]] if "series" in v else [v["result"]]
            assert results and all(r["audience"] == audience for r in results)
            assert v["question"].endswith("?")


def test_vary_runs_compute_each_definition_separately(engine):
    prod = run_product(engine, "executive_overview")
    v = next(x for x in prod["visuals"] if x["key"] == "quality_summary")
    assert [s["value"] for s in v["series"]][:2] == ["ED_ARRIVAL_TO_DEPARTURE", "ED_ARRIVAL_TO_ADMISSION"]
    assert len({s["result"]["query_id"] for s in v["series"]}) == len(v["series"])


def test_bottleneck_product_has_no_stacked_medians(engine):
    reg = engine.registry
    for p in reg.products:
        for v in p["visuals"]:
            if v["visual"] in {"stacked_bar", "stage_bar"}:
                assert all(reg.metrics[m].type != "distribution" for m in v["request"]["metrics"]), v["key"]


def test_unknown_product_is_rejected(engine):
    with pytest.raises(AnalyticsError):
        run_product(engine, "revenue_dashboard")


# ----------------------------------------------------------------------------- export
def _all_keys(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield k
            yield from _all_keys(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _all_keys(v)


def test_export_writes_a_safe_reproducible_snapshot(fixture_build, tmp_path):
    out = tmp_path / "dashboard"
    manifest = export_dashboard(fixture_build["db"], out)
    assert manifest["contains_row_level_data"] is False
    assert manifest["data_tier"]["label"] == "Synthetic test fixture · not real data"
    assert manifest["disclosure"]["public_min_cell_size"] == 11
    for name, meta in manifest["files"].items():
        raw = (out / name).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == meta["sha256"]
        doc = json.loads(raw)
        assert not (set(_all_keys(doc)) & FORBIDDEN_KEYS), name
        assert b"subject_id" not in raw and b"_ts_shifted" not in raw
    registry = json.loads((out / "registry.json").read_text(encoding="utf-8"))
    assert set(registry["design_tokens"]["status"]) >= {
        "within_target",
        "approaching_target",
        "outside_target",
    }
    assert all(
        json.loads((out / f"products/{p}.json").read_text(encoding="utf-8"))["audience"] == "public"
        for p in manifest["products"]
    )
    # Re-export over a previous snapshot is allowed.
    export_dashboard(fixture_build["db"], out)


def test_export_applies_small_cell_policy(fixture_build, tmp_path):
    export_dashboard(fixture_build["db"], tmp_path / "d")
    doc = json.loads((tmp_path / "d/products/lab_performance.json").read_text(encoding="utf-8"))
    cells = [
        c
        for v in doc["visuals"]
        for r in ([s["result"] for s in v["series"]] if "series" in v else [v["result"]])
        for row in r["rows"]
        for c in row["values"].values()
    ]
    assert any(c["status"] == "suppressed" and c["value"] is None and c["n"] is None for c in cells)
    assert not any(
        c["status"] == "ok" and c.get("disclosure") != "accounting" and c["n"] is not None and 0 < c["n"] < 11
        for c in cells
    )


def test_export_refuses_a_foreign_directory(fixture_build, tmp_path):
    (tmp_path / "keep.txt").write_text("not a snapshot", encoding="utf-8")
    with pytest.raises(FileExistsError):
        export_dashboard(fixture_build["db"], tmp_path)
    assert (tmp_path / "keep.txt").exists()


def test_export_refuses_credentialed_tier(fixture_build, tmp_path, monkeypatch):
    monkeypatch.setattr(
        AnalyticsEngine,
        "data_tier",
        lambda self: {
            "code": "credentialed_full",
            "label": "x",
            "scope_note": "",
            "public_export_allowed": False,
        },
    )
    with pytest.raises(AnalyticsError) as exc:
        export_dashboard(fixture_build["db"], tmp_path / "out")
    assert exc.value.code == "not_public"
    assert not (tmp_path / "out").exists()


# ----------------------------------------------------------------------------- CLI
def test_cli_metrics_list_and_validate(fixture_env, capsys):
    assert cli.main(["metrics", "list"]) == 0
    assert "tat_median_minutes" in capsys.readouterr().out
    assert cli.main(["metrics", "validate", "--target", "fixtures"]) == 0
    assert "every product request" in capsys.readouterr().out
    assert cli.main(["metrics", "docs", "--check"]) == 0


def test_cli_query_median_by_priority(fixture_env, capsys):
    rc = cli.main(
        [
            "query",
            "--target",
            "fixtures",
            "--metric",
            "tat_median_minutes",
            "--tat-definition",
            "LAB_COLLECT_TO_FIRST_RESULT",
            "--by",
            "lab_priority",
            "--compare-to-target",
            "--json",
        ]
    )
    assert rc == 0
    res = json.loads(capsys.readouterr().out)
    assert res["totals"]["values"]["tat_median_minutes"]["value"] == 60.0


def test_cli_query_text_output(fixture_env, capsys):
    rc = cli.main(
        [
            "query",
            "--target",
            "fixtures",
            "--metric",
            "tat_p90_minutes",
            "--metric",
            "tat_median_minutes",
            "--tat-definition",
            "ED_ARRIVAL_TO_DEPARTURE",
            "--by",
            "acuity",
            "--filter",
            "acuity=ESI_2,ESI_3",
            "--show-sql",
        ]
    )
    out = capsys.readouterr().out
    assert rc == 0
    assert "Synthetic test fixture" in out and "-- parameters:" in out and "ESI 2" in out


def test_cli_rejects_calendar_request(fixture_env, capsys):
    rc = cli.main(
        [
            "query",
            "--target",
            "fixtures",
            "--metric",
            "tat_median_minutes",
            "--tat-definition",
            "ED_ARRIVAL_TO_DEPARTURE",
            "--filter",
            "month=2150-03",
            "--json",
        ]
    )
    assert rc == 2
    assert json.loads(capsys.readouterr().out)["error"]["code"] == "calendar_analysis_unavailable"


def test_cli_request_json_and_evidence(fixture_env, capsys):
    req = json.dumps(
        {
            "metrics": ["tat_within_target_rate"],
            "tat_definition": "LAB_COLLECT_TO_FIRST_RESULT",
            "dimensions": ["lab_priority"],
        }
    )
    assert cli.main(["query", "--target", "fixtures", "--request", req, "--evidence"]) == 0
    ev = json.loads(capsys.readouterr().out)
    assert ev and all(e["source_query_id"].startswith("q_") for e in ev)


def test_cli_product_and_export(fixture_env, tmp_path, capsys):
    assert cli.main(["product", "workflow_bottlenecks", "--target", "fixtures", "--public"]) == 0
    assert "Workflow Bottlenecks" in capsys.readouterr().out
    out = tmp_path / "snap"
    assert cli.main(["export-dashboard", "--target", "fixtures", "--out", str(out)]) == 0
    assert (out / "manifest.json").exists()


def test_export_refuses_row_level_fields_and_writes_nothing(fixture_build, tmp_path, monkeypatch):
    from h_analyze.analytics import export as export_module

    monkeypatch.setattr(
        export_module,
        "build_documents",
        lambda engine: ({"products/x.json": {"rows": [{"subject_id": 10000032}]}}, {}),
    )
    with pytest.raises(AnalyticsError) as exc:
        export_dashboard(fixture_build["db"], tmp_path / "out")
    assert exc.value.code == "not_public"
    assert "subject_id" in str(exc.value.details)
    assert not (tmp_path / "out").exists()
