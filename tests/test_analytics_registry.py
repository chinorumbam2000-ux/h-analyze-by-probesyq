"""Static tests of the governed registry, request contract and target rule (no warehouse)."""

from __future__ import annotations

import re
import shutil
from pathlib import Path

import pytest
import yaml

from h_analyze.analytics import docgen
from h_analyze.analytics.errors import ERROR_CODES, AnalyticsError, RegistryError
from h_analyze.analytics.registry import load_registry
from h_analyze.analytics.request import QueryRequest, is_calendar_name
from h_analyze.analytics.targets import Target, resolve_target, target_status
from h_analyze.paths import DOCS_DIR, METRICS_DIR

# Every metric key governed by the Phase 3 catalogue must still exist with its meaning.
PHASE3_METRICS = {
    "tat_population_volume",
    "tat_eligible_volume",
    "tat_exclusion_rate",
    "tat_median_minutes",
    "tat_p90_minutes",
    "tat_mean_minutes",
    "tat_within_target_rate",
    "tat_review_flag_rate",
    "stage_mean_minutes",
    "stage_share_of_path_time",
    "complete_path_volume",
    "ed_visit_volume",
    "ed_admitted_share",
    "ed_first_lab_coverage_rate",
    "ed_pyxis_chart_coverage_rate",
    "lab_specimen_volume",
    "lab_result_volume",
    "lab_result_completeness_rate",
    "lab_point_of_care_like_share",
    "lab_care_unit_attribution_rate",
    "lab_ed_attribution_rate",
    "dq_flagged_rate",
    "pipeline_rows_lost",
    "pipeline_tests_failed",
}


@pytest.fixture(scope="module")
def reg():
    return load_registry()


def _mutated(tmp_path: Path, fname: str, mutate) -> Path:
    d = tmp_path / "metrics"
    shutil.copytree(METRICS_DIR, d)
    path = d / fname
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    mutate(data)
    path.write_text(yaml.safe_dump(data, sort_keys=False), encoding="utf-8")
    return d


def _problems(tmp_path: Path, fname: str, mutate) -> str:
    with pytest.raises(RegistryError) as exc:
        load_registry(_mutated(tmp_path, fname, mutate))
    return "\n".join(exc.value.problems)


def _metric(data: dict, key: str) -> dict:
    return next(m for m in data["metrics"] if m["key"] == key)


# ----------------------------------------------------------------------------- registry
def test_registry_loads_and_covers_phase3_catalogue(reg):
    assert PHASE3_METRICS <= set(reg.metrics)
    assert {m.type for m in reg.metrics.values()} == {"count", "distribution", "rate", "additive", "derived"}
    assert len(reg.products) == 5


def test_phase3_metric_meanings_are_unchanged(reg):
    med, p90 = reg.metrics["tat_median_minutes"], reg.metrics["tat_p90_minutes"]
    assert (med.aggregation, med.quantile, med.value_field) == ("quantile", 0.5, "tat_minutes")
    assert (p90.aggregation, p90.quantile) == ("quantile", 0.9)
    for m in (med, p90, reg.metrics["tat_mean_minutes"]):
        assert [(c.column, c.op) for c in m.scope] == [("is_tat_eligible", "is_true")]
    assert (med.min_n_display, p90.min_n_display) == (10, 30)
    share = reg.metrics["stage_share_of_path_time"]
    assert (share.numerator_field, share.denominator_field) == ("stage_minutes", "path_total_minutes")
    assert [(c.column, c.op) for c in share.scope] == [("is_complete_path", "is_true")]


def test_distribution_metrics_read_detail_facts_only(reg):
    for m in reg.metrics.values():
        if m.aggregation in {"quantile", "mean"}:
            assert reg.sources[m.source].detail, m.key
            assert reg.sources[m.source].relation.startswith("main_core.fct_"), m.key


def test_duplicate_metric_key_rejected(tmp_path):
    msg = _problems(tmp_path, "metrics.yml", lambda d: d["metrics"].append(dict(d["metrics"][0])))
    assert "duplicate key" in msg


def test_duplicate_dimension_key_rejected(tmp_path):
    msg = _problems(tmp_path, "dimensions.yml", lambda d: d["dimensions"].append(dict(d["dimensions"][0])))
    assert "duplicate key" in msg


def test_invalid_source_rejected(tmp_path):
    msg = _problems(
        tmp_path,
        "metrics.yml",
        lambda d: _metric(d, "tat_median_minutes").update(source="raw_mimic_ed_edstays"),
    )
    assert "unknown source" in msg


def test_unsupported_type_and_aggregation_rejected(tmp_path):
    def mutate(d):
        _metric(d, "tat_median_minutes").update(type="percentile_rollup")
        _metric(d, "ed_visit_volume").update(aggregation="median_of_medians")

    msg = _problems(tmp_path, "metrics.yml", mutate)
    assert "unsupported type percentile_rollup" in msg
    assert "unsupported aggregation median_of_medians" in msg


def test_percentile_on_aggregated_source_rejected(tmp_path):
    def mutate(d):
        d["metrics"].append(
            {
                **_metric(d, "tat_median_minutes"),
                "key": "rolled_up_median",
                "source": "ops_data_quality_flags",
                "value_field": "flagged_rate",
                "scope": [],
            }
        )

    msg = _problems(tmp_path, "metrics.yml", mutate)
    assert "percentile rule" in msg


def test_reading_a_stored_percentile_column_rejected(tmp_path):
    def mutate(d):
        _metric(d, "tat_total_minutes").update(value_field="p90_minutes")

    assert "pre-aggregated statistic column" in _problems(tmp_path, "metrics.yml", mutate)


def test_sql_fragment_in_registry_rejected(tmp_path):
    def mutate(d):
        _metric(d, "tat_total_minutes").update(value_field="tat_minutes); drop table x; --")

    assert "not a valid identifier" in _problems(tmp_path, "metrics.yml", mutate)


def test_unknown_metric_field_rejected(tmp_path):
    msg = _problems(tmp_path, "metrics.yml", lambda d: _metric(d, "ed_visit_volume").update(sql="select 1"))
    assert "unknown fields ['sql']" in msg


def test_calendar_dimension_cannot_be_registered(tmp_path):
    def mutate(d):
        d["dimensions"].append(
            {
                "key": "month",
                "label": "Month",
                "description": "x",
                "columns": {"fct_ed_visits": "arrival_hour_of_day"},
            }
        )

    assert "calendar dimensions are not allowed" in _problems(tmp_path, "dimensions.yml", mutate)


def test_dimension_column_for_unknown_source_rejected(tmp_path):
    def mutate(d):
        d["dimensions"][0]["columns"]["raw_mimic_hosp_labevents"] = "charttime"

    assert "unknown source raw_mimic_hosp_labevents" in _problems(tmp_path, "dimensions.yml", mutate)


@pytest.mark.parametrize(
    "visual, request_patch, expected",
    [
        ("donut", {"dimensions": ["lab_test"]}, "closed values"),
        (
            "donut",
            {"metrics": ["tat_median_minutes"], "dimensions": ["target_status"]},
            "only shows metric types",
        ),
        ("heatmap", {"dimensions": ["lab_priority"]}, "needs 2-2 dimensions"),
        (
            "stacked_bar",
            {"metrics": ["tat_median_minutes"], "dimensions": ["lab_priority", "shift"]},
            "only shows metric types",
        ),
        ("histogram", {"dimensions": ["lab_priority"]}, "must be grouped by a duration_bin dimension"),
        ("scatter", {"metrics": ["tat_median_minutes"], "dimensions": ["care_unit"]}, "at least 2 metrics"),
    ],
)
def test_visual_rules_enforced(tmp_path, visual, request_patch, expected):
    def mutate(d):
        v = {
            "key": "bad_visual",
            "title": "t",
            "visual": visual,
            "question": "q?",
            "why": "w",
            "request": {
                "metrics": ["tat_eligible_volume"],
                "tat_definition": "LAB_COLLECT_TO_FIRST_RESULT",
                **request_patch,
            },
        }
        d["products"][0]["visuals"].append(v)

    assert expected in _problems(tmp_path, "products.yml", mutate)


def test_product_with_unknown_metric_rejected(tmp_path):
    def mutate(d):
        d["products"][0]["visuals"][0]["request"]["metrics"] = ["revenue"]

    assert "unknown metrics ['revenue']" in _problems(tmp_path, "products.yml", mutate)


def test_every_metric_type_has_interpretation(reg):
    assert set(reg.interpretation) == set(reg.metric_types)


# ----------------------------------------------------------------------------- request contract
CAL = {"date", "month", "weekday", "weekend", "quarter", "year", "yoy", "period", "week", "day"}
PARSE = {
    "known_names": {"tat_median_minutes", "hour_of_day", "lab_priority", "day_part"},
    "calendar_terms": CAL,
    "calendar_message": "calendar",
}


@pytest.mark.parametrize(
    "name",
    [
        "month",
        "by_month",
        "date_range",
        "admit_date",
        "day-of-week",
        "WEEKDAY",
        "is_weekend",
        "previous_period",
        "yoy",
    ],
)
def test_calendar_names_detected(name):
    assert is_calendar_name(name, CAL)


def test_registered_names_are_not_calendar_names():
    req = QueryRequest.from_dict(
        {"metrics": ["tat_median_minutes"], "dimensions": ["hour_of_day", "day_part"]}, **PARSE
    )
    assert req.dimensions == ("hour_of_day", "day_part")


@pytest.mark.parametrize(
    "payload, code",
    [
        ({"metrics": ["tat_median_minutes"], "sql": "select 1"}, "unknown_parameter"),
        ({"metrics": ["tat_median_minutes"], "table": "main_core.fct_turnaround_times"}, "unknown_parameter"),
        (
            {"metrics": ["tat_median_minutes"], "date_range": ["2150-01-01", "2150-02-01"]},
            "calendar_analysis_unavailable",
        ),
        ({"metrics": ["tat_median_minutes"], "compare_to": "previous_period"}, "unknown_parameter"),
        ({"metrics": ["tat_median_minutes"], "previous_period": True}, "calendar_analysis_unavailable"),
        (
            {"metrics": ["tat_median_minutes"], "filters": {"month": ["2150-03"]}},
            "calendar_analysis_unavailable",
        ),
        ({"metrics": ["tat_median_minutes"], "order_by": {"by": "weekday"}}, "calendar_analysis_unavailable"),
        (
            {"metrics": "x", "dimensions": "lab_priority", "filters": {"lab_priority": [1.5]}},
            "invalid_filter_value",
        ),
        ({"metrics": []}, "invalid_request"),
        ({"metrics": ["tat_median_minutes"], "limit": "10"}, "invalid_limit"),
        (
            {"metrics": ["tat_median_minutes"], "order_by": {"by": "tat_median_minutes", "direction": "up"}},
            "invalid_order",
        ),
        ({"metrics": ["tat_median_minutes"], "audience": "everyone"}, "invalid_request"),
        ("select * from x", "invalid_request"),
    ],
)
def test_request_shape_rejections(payload, code):
    with pytest.raises(AnalyticsError) as exc:
        QueryRequest.from_dict(payload, **PARSE)
    assert exc.value.code == code


def test_canonical_request_is_order_independent():
    a = QueryRequest.from_dict(
        {"metrics": ["tat_median_minutes"], "filters": {"lab_priority": ["STAT"], "day_part": ["MORNING"]}},
        **PARSE,
    )
    b = QueryRequest.from_dict(
        {"filters": {"day_part": ["MORNING"], "lab_priority": ["STAT"]}, "metrics": ["tat_median_minutes"]},
        **PARSE,
    )
    assert a.canonical_json() == b.canonical_json()


# ----------------------------------------------------------------------------- target rule
@pytest.mark.parametrize(
    "value, status",
    [
        (0, "within_target"),
        (54, "within_target"),
        (54.01, "approaching_target"),
        (60, "approaching_target"),
        (60.01, "outside_target"),
        (None, None),
    ],
)
def test_target_status_bands(value, status):
    assert target_status(value, 60, 90) == status


def test_no_threshold_is_no_target():
    assert target_status(30, None, None) == "no_target"


def _t(code, dim, val):
    return Target(
        code,
        "LAB_COLLECT_TO_FIRST_RESULT",
        dim,
        val,
        60,
        "lte",
        "minutes",
        "demo_target",
        "demo_target",
        "",
        "",
        90,
    )


def test_segment_target_beats_all():
    targets = [_t("ALL", "all", None), _t("STAT", "lab_priority", "STAT")]
    assert resolve_target(targets, {"lab_priority": "STAT"}).target_code == "STAT"
    assert resolve_target(targets, {"lab_priority": "ROUTINE"}).target_code == "ALL"
    assert resolve_target(targets[1:], {}) is None


# ----------------------------------------------------------------------------- docs in sync
def test_generated_doc_sections_are_current(reg):
    assert docgen.stale_docs(reg) == [], "run `uv run h-analyze metrics docs`"


def test_api_contract_documents_every_error_code():
    text = (DOCS_DIR / "analytical-api-contract.md").read_text(encoding="utf-8")
    missing = [c for c in ERROR_CODES if f"`{c}`" not in text]
    assert not missing


def test_api_contract_documents_every_request_field():
    from h_analyze.analytics.request import REQUEST_FIELDS

    text = (DOCS_DIR / "analytical-api-contract.md").read_text(encoding="utf-8")
    assert all(re.search(rf"`{f}`", text) for f in REQUEST_FIELDS)
