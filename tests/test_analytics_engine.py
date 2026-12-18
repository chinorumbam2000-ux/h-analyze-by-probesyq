"""Golden tests of the governed query engine on the synthetic fixture warehouse.

The fixture rows are hand-written (data/fixtures/synthetic), so every expected value here
is known in advance and does not move with the open demo.
"""

from __future__ import annotations

import math

import duckdb
import pytest

from h_analyze.analytics.engine import AnalyticsEngine
from h_analyze.analytics.errors import AnalyticsError
from h_analyze.analytics.evidence import evidence_from_result
from h_analyze.analytics.targets import target_status

ED_LOS = "ED_ARRIVAL_TO_DEPARTURE"
LAB_FIRST = "LAB_COLLECT_TO_FIRST_RESULT"


@pytest.fixture(scope="module")
def engine(fixture_build):
    eng = AnalyticsEngine(fixture_build["db"])
    yield eng
    eng.close()


def q(engine, **request):
    return engine.query(request)


def vals(result, metric):
    return {
        tuple(d["value"] for d in r["dimensions"].values()): r["values"][metric]["value"]
        for r in result["rows"]
    }


def quantile_cont(values: list[float], p: float) -> float:
    """DuckDB quantile_cont: linear interpolation at position p * (n - 1)."""
    xs = sorted(values)
    pos = p * (len(xs) - 1)
    lo, hi = math.floor(pos), math.ceil(pos)
    return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo)


# ----------------------------------------------------------------------------- golden values
def test_ed_los_median_and_p90(engine):
    r = q(
        engine,
        metrics=["tat_median_minutes", "tat_p90_minutes", "tat_eligible_volume"],
        tat_definition=ED_LOS,
    )
    v = r["rows"][0]["values"]
    assert (v["tat_median_minutes"]["value"], v["tat_p90_minutes"]["value"]) == (300.0, 618.0)
    assert v["tat_eligible_volume"]["value"] == 8
    assert r["sample_size"]["tat_median_minutes"]["n"] == 8


def test_lab_first_result_overall_and_by_priority(engine):
    r = q(
        engine,
        metrics=["tat_median_minutes", "tat_p90_minutes"],
        tat_definition=LAB_FIRST,
        dimensions=["lab_priority"],
    )
    med = vals(r, "tat_median_minutes")
    assert med[("STAT",)] == 40.0 and med[("ROUTINE",)] == 90.0
    total = r["totals"]["values"]
    assert (total["tat_median_minutes"]["value"], total["tat_p90_minutes"]["value"]) == (60.0, 3540.0)


def test_percentiles_are_computed_from_detail_rows_per_group(engine, fixture_db):
    """Every group's median and P90 equal a recomputation from that group's eligible rows."""
    for definition, dim, col in [
        (LAB_FIRST, "lab_priority", "lab_priority_key"),
        (ED_LOS, "acuity", "acuity_key"),
        (LAB_FIRST, "hour_of_day", "start_hour_of_day"),
    ]:
        r = q(
            engine,
            metrics=["tat_median_minutes", "tat_p90_minutes"],
            tat_definition=definition,
            dimensions=[dim],
        )
        for row in r["rows"]:
            key = row["dimensions"][dim]["value"]
            detail = [
                x[0]
                for x in fixture_db.execute(
                    f"select tat_minutes from main_core.fct_turnaround_times where tat_definition_code = ? "
                    f"and is_tat_eligible and {col} = ?",
                    [definition, key],
                ).fetchall()
            ]
            if not detail:
                assert row["values"]["tat_median_minutes"]["value"] is None
                continue
            assert row["values"]["tat_median_minutes"]["value"] == pytest.approx(quantile_cont(detail, 0.5))
            assert row["values"]["tat_p90_minutes"]["value"] == pytest.approx(quantile_cont(detail, 0.9))
            assert row["values"]["tat_median_minutes"]["n"] == len(detail)


def test_overall_median_is_not_rolled_up_from_groups(engine):
    r = q(engine, metrics=["tat_median_minutes"], tat_definition=LAB_FIRST, dimensions=["lab_priority"])
    group_medians = [v for v in vals(r, "tat_median_minutes").values() if v is not None]
    assert sorted(group_medians) == [40.0, 90.0]
    assert r["totals"]["values"]["tat_median_minutes"]["value"] == 60.0  # median of medians would be 65
    # A filtered request recomputes from detail rather than picking a group's number.
    f = q(
        engine, metrics=["tat_median_minutes"], tat_definition=LAB_FIRST, filters={"lab_priority": ["STAT"]}
    )
    assert f["rows"][0]["values"]["tat_median_minutes"]["value"] == 40.0


def test_compiled_percentile_reads_the_detail_fact(engine):
    cq = engine.compile(
        {"metrics": ["tat_p90_minutes"], "tat_definition": LAB_FIRST, "dimensions": ["shift"]}
    )
    assert "quantile_cont(f.tat_minutes, 0.9)" in cq.sql
    assert "from main_core.fct_turnaround_times f" in cq.sql
    assert "main_ops" not in cq.sql


def test_stage_means_add_up_to_mean_total_and_shares_to_one(engine, fixture_db):
    r = q(
        engine,
        metrics=["stage_mean_minutes", "stage_share_of_path_time", "complete_path_volume"],
        pathway="LAB_SPECIMEN_RESULT_PATHWAY",
        dimensions=["workflow_stage"],
    )
    means = vals(r, "stage_mean_minutes")
    shares = vals(r, "stage_share_of_path_time")
    mean_total = fixture_db.execute(
        "select avg(path_total_minutes) from (select distinct workflow_id, path_total_minutes "
        "from main_core.fct_workflow_stage_durations where pathway_code = 'LAB_SPECIMEN_RESULT_PATHWAY' "
        "and is_complete_path)"
    ).fetchall()[0][0]
    assert sum(means.values()) == pytest.approx(mean_total)
    assert sum(shares.values()) == pytest.approx(1.0)
    assert r["totals"] is None  # stage metrics are only meaningful per stage


def test_stage_metric_requires_stage_dimension(engine):
    with pytest.raises(AnalyticsError) as exc:
        q(engine, metrics=["stage_share_of_path_time"], pathway="ED_ADMITTED_PATHWAY")
    assert exc.value.code == "missing_required_dimension"


# ----------------------------------------------------------------------------- denominators
def test_rates_use_their_declared_denominators(engine, fixture_db):
    r = q(
        engine,
        metrics=[
            "tat_exclusion_rate",
            "tat_within_target_rate",
            "tat_population_volume",
            "tat_eligible_volume",
            "tat_excluded_volume",
        ],
        tat_definition=LAB_FIRST,
    )
    v = r["rows"][0]["values"]
    assert (
        v["tat_population_volume"]["value"],
        v["tat_eligible_volume"]["value"],
        v["tat_excluded_volume"]["value"],
    ) == (11, 8, 3)
    assert v["tat_exclusion_rate"]["value"] == pytest.approx(3 / 11)
    assert v["tat_exclusion_rate"]["n"] == 11
    assert v["tat_within_target_rate"]["value"] == pytest.approx(6 / 8)  # eligible rows with a target
    assert v["tat_within_target_rate"]["n"] == 8


def test_quality_context_balances(engine):
    qc = q(engine, metrics=["tat_median_minutes"], tat_definition=LAB_FIRST)["quality_context"]
    assert qc["population"]["value"] == qc["eligible"]["value"] + qc["excluded"]["value"]
    assert sum(x["value"] for x in qc["exclusion_reasons"]) == qc["excluded"]["value"]
    assert {x["reason"] for x in qc["exclusion_reasons"]} == {
        "point_of_care_like",
        "missing_end_timestamp",
        "negative_duration",
    }
    assert {f["reason"] for f in qc["quality_flags"]} >= {"zero_duration", "exceeds_review_threshold"}


def test_quality_context_follows_filters(engine):
    qc = q(
        engine, metrics=["tat_median_minutes"], tat_definition=LAB_FIRST, filters={"lab_priority": ["STAT"]}
    )["quality_context"]
    assert qc["eligible"]["value"] == 5


def test_public_quality_context_is_whole_definition_only(engine):
    public = q(
        engine,
        metrics=["tat_median_minutes"],
        tat_definition=LAB_FIRST,
        filters={"lab_priority": ["STAT"]},
        audience="public",
    )["quality_context"]
    internal = q(engine, metrics=["tat_median_minutes"], tat_definition=LAB_FIRST)["quality_context"]
    # A filtered public view never gets a filtered (small, patient-attribute) quality block.
    assert public["scope"] == "whole_definition"
    assert public["eligible"]["value"] == internal["eligible"]["value"]
    assert not public.get("quality_flags")


def test_non_tat_source_states_quality_context_is_not_applicable(engine):
    qc = q(engine, metrics=["ed_visit_volume"])["quality_context"]
    assert qc["available"] is False


# ----------------------------------------------------------------------------- targets
def test_row_level_target_status_matches_governed_rule(fixture_db):
    rows = fixture_db.execute(
        "select tat_minutes, target_threshold_minutes, t.amber_from_pct_of_threshold, f.target_status "
        "from main_core.fct_turnaround_times f left join main_config.seed_tat_targets t using (target_code) "
        "where f.is_tat_eligible"
    ).fetchall()
    assert rows
    for minutes, threshold, pct, status in rows:
        assert target_status(minutes, threshold, pct) == status


def test_target_status_composition_for_ed_los(engine):
    r = q(engine, metrics=["tat_population_volume"], tat_definition=ED_LOS, dimensions=["target_status"])
    assert vals(r, "tat_population_volume") == {
        ("within_target",): 4,
        ("approaching_target",): 2,
        ("outside_target",): 2,
        ("excluded",): 1,
    }


def test_aggregate_target_comparison_is_segment_aware(engine):
    r = q(
        engine,
        metrics=["tat_median_minutes", "tat_p90_minutes"],
        tat_definition=LAB_FIRST,
        dimensions=["lab_priority"],
        compare_to_target=True,
    )
    by = {row["dimensions"]["lab_priority"]["value"]: row["target"] for row in r["rows"]}
    assert by["STAT"]["tat_median_minutes"]["target_code"] == "DEMO_LAB_FIRST_STAT"
    assert by["STAT"]["tat_median_minutes"]["status"] == "within_target"  # 40 <= 54
    assert by["STAT"]["tat_median_minutes"]["gap"] == -20.0
    assert by["ROUTINE"]["tat_median_minutes"]["target_code"] == "DEMO_LAB_FIRST_ROUTINE"
    assert by["ROUTINE"]["tat_p90_minutes"]["status"] == "outside_target"
    assert by["NOT_RECORDED"]["tat_median_minutes"]["status"] == "no_target"
    assert r["totals"]["target"]["tat_median_minutes"]["status"] == "no_target"  # targets are per priority
    assert {t["target_type"] for t in r["target"]["targets"]} == {"demo_target"}


def test_single_value_filter_selects_the_segment_target(engine):
    r = q(
        engine,
        metrics=["tat_median_minutes"],
        tat_definition=LAB_FIRST,
        filters={"lab_priority": ["STAT"]},
        compare_to_target=True,
    )
    assert r["rows"][0]["target"]["tat_median_minutes"]["target_code"] == "DEMO_LAB_FIRST_STAT"


def test_ed_los_median_against_demo_target(engine):
    r = q(engine, metrics=["tat_median_minutes"], tat_definition=ED_LOS, compare_to_target=True)
    t = r["rows"][0]["target"]["tat_median_minutes"]
    assert (t["target_code"], t["threshold"], t["status"]) == ("DEMO_ED_LOS", 360.0, "within_target")


# ----------------------------------------------------------------------------- rejections
@pytest.mark.parametrize(
    "request_, code",
    [
        (
            {"metrics": ["tat_median_minutes"], "tat_definition": ED_LOS, "dimensions": ["month"]},
            "calendar_analysis_unavailable",
        ),
        (
            {"metrics": ["tat_median_minutes"], "tat_definition": ED_LOS, "dimensions": ["day_of_week"]},
            "calendar_analysis_unavailable",
        ),
        (
            {
                "metrics": ["tat_median_minutes"],
                "tat_definition": ED_LOS,
                "filters": {"date": ["2150-01-01"]},
            },
            "calendar_analysis_unavailable",
        ),
        (
            {"metrics": ["tat_median_minutes"], "tat_definition": ED_LOS, "date_from": "2150-01-01"},
            "calendar_analysis_unavailable",
        ),
        (
            {"metrics": ["tat_median_minutes"], "tat_definition": ED_LOS, "dimensions": ["quarter"]},
            "calendar_analysis_unavailable",
        ),
        ({"metrics": ["ed_visits_by_month"]}, "calendar_analysis_unavailable"),
        (
            {"metrics": ["tat_median_minutes"], "tat_definition": ED_LOS, "dimensions": ["is_weekend"]},
            "calendar_analysis_unavailable",
        ),
        (
            {"metrics": ["tat_median_minutes"], "tat_definition": ED_LOS, "year_over_year": True},
            "calendar_analysis_unavailable",
        ),
        ({"metrics": ["revenue"]}, "unknown_metric"),
        ({"metrics": ["tat_median_minutes"]}, "missing_parameter"),
        ({"metrics": ["tat_median_minutes"], "tat_definition": "ED_LOS_FAST"}, "unknown_tat_definition"),
        (
            {"metrics": ["stage_mean_minutes"], "pathway": "NOPE", "dimensions": ["workflow_stage"]},
            "unknown_pathway",
        ),
        ({"metrics": ["ed_visit_volume"], "tat_definition": ED_LOS}, "unknown_parameter"),
        (
            {"metrics": ["tat_median_minutes", "ed_visit_volume"], "tat_definition": ED_LOS},
            "incompatible_metrics",
        ),
        (
            {"metrics": ["tat_median_minutes"], "tat_definition": ED_LOS, "dimensions": ["colour"]},
            "unknown_dimension",
        ),
        (
            {"metrics": ["tat_median_minutes"], "tat_definition": ED_LOS, "dimensions": ["lab_priority"]},
            "invalid_dimension_for_metric",
        ),
        (
            {
                "metrics": ["tat_median_minutes"],
                "tat_definition": ED_LOS,
                "filters": {"lab_priority": ["STAT"]},
            },
            "invalid_dimension_for_metric",
        ),
        (
            {"metrics": ["tat_median_minutes"], "tat_definition": LAB_FIRST, "dimensions": ["disposition"]},
            "invalid_dimension_for_metric",
        ),
        (
            {
                "metrics": ["tat_median_minutes"],
                "tat_definition": "ED_ARRIVAL_TO_ADMISSION",
                "dimensions": ["disposition"],
            },
            "invalid_dimension_for_metric",
        ),
        (
            {
                "metrics": ["tat_median_minutes"],
                "tat_definition": "LAB_COLLECT_TO_LAST_RESULT",
                "dimensions": ["result_completeness"],
            },
            "invalid_dimension_for_metric",
        ),
        (
            {"metrics": ["tat_median_minutes"], "tat_definition": LAB_FIRST, "dimensions": ["lab_test"]},
            "invalid_dimension_for_metric",
        ),
        ({"metrics": ["lab_specimen_volume"], "dimensions": ["acuity"]}, "invalid_dimension_for_metric"),
        (
            {
                "metrics": ["tat_median_minutes"],
                "tat_definition": LAB_FIRST,
                "filters": {"care_unit": ["NOT_A_UNIT"]},
            },
            "invalid_filter_value",
        ),
        (
            {
                "metrics": ["tat_median_minutes"],
                "tat_definition": LAB_FIRST,
                "filters": {"lab_priority": ["URGENT"]},
            },
            "invalid_filter_value",
        ),
        (
            {
                "metrics": ["tat_eligible_volume"],
                "tat_definition": LAB_FIRST,
                "filters": {"duration_bin": ["0"]},
            },
            "invalid_filter",
        ),
        (
            {
                "metrics": ["tat_median_minutes"],
                "tat_definition": LAB_FIRST,
                "dimensions": ["lab_priority", "shift", "care_unit"],
            },
            "too_many_dimensions",
        ),
        ({"metrics": ["ed_visit_volume"], "compare_to_target": True}, "target_not_available"),
        (
            {
                "metrics": ["tat_median_minutes"],
                "tat_definition": LAB_FIRST,
                "order_by": {"by": "tat_p90_minutes"},
            },
            "invalid_order",
        ),
        ({"metrics": ["tat_median_minutes"], "tat_definition": LAB_FIRST, "limit": 0}, "invalid_limit"),
        ({"metrics": ["tat_median_minutes"], "tat_definition": LAB_FIRST, "limit": 100000}, "invalid_limit"),
    ],
)
def test_invalid_requests_are_rejected(engine, request_, code):
    with pytest.raises(AnalyticsError) as exc:
        engine.query(request_)
    assert exc.value.code == code
    if code == "calendar_analysis_unavailable":
        assert "patient dates are shifted" in exc.value.message


# ----------------------------------------------------------------------------- injection
INJECTIONS = [
    "STAT' OR '1'='1",
    "STAT; DROP TABLE main_core.fct_turnaround_times; --",
    "x') union select * from raw_meta.load_log --",
    "1=1",
    "*",
]


@pytest.mark.parametrize("payload", INJECTIONS)
def test_injection_in_filter_values_is_rejected(engine, payload):
    with pytest.raises(AnalyticsError) as exc:
        engine.query(
            {
                "metrics": ["tat_median_minutes"],
                "tat_definition": LAB_FIRST,
                "filters": {"lab_priority": [payload]},
            }
        )
    assert exc.value.code == "invalid_filter_value"


@pytest.mark.parametrize("payload", INJECTIONS)
def test_injection_in_names_is_rejected(engine, payload):
    for request_ in (
        {"metrics": [payload]},
        {"metrics": ["tat_median_minutes"], "tat_definition": payload},
        {"metrics": ["tat_median_minutes"], "tat_definition": LAB_FIRST, "dimensions": [payload]},
        {"metrics": ["tat_median_minutes"], "tat_definition": LAB_FIRST, "filters": {payload: ["x"]}},
    ):
        with pytest.raises(AnalyticsError):
            engine.query(request_)


def test_caller_values_are_bound_never_inlined(engine):
    cq = engine.compile(
        {
            "metrics": ["tat_median_minutes"],
            "tat_definition": LAB_FIRST,
            "dimensions": ["shift"],
            "filters": {"lab_priority": ["STAT", "ROUTINE"], "care_unit": ["UNATTRIBUTED"]},
        }
    )
    for value in (LAB_FIRST, "STAT", "ROUTINE", "UNATTRIBUTED"):
        assert value not in cq.sql
        assert value in cq.params
    assert ";" not in cq.sql and "--" not in cq.sql


def test_engine_connection_is_read_only(engine):
    with pytest.raises(duckdb.Error):
        engine.con.execute("create table main_core.injected (x int)")


def test_hour_filter_accepts_string_or_integer(engine):
    a = q(engine, metrics=["lab_specimen_volume"], filters={"hour_of_day": ["7"]})
    b = q(engine, metrics=["lab_specimen_volume"], filters={"hour_of_day": [7]})
    assert a["rows"] == b["rows"]


# ----------------------------------------------------------------------------- disclosure and tier
def test_public_output_suppresses_small_cells(engine):
    internal = q(
        engine,
        metrics=["tat_eligible_volume", "tat_median_minutes"],
        tat_definition=LAB_FIRST,
        dimensions=["lab_priority"],
    )
    public = q(
        engine,
        metrics=["tat_eligible_volume", "tat_median_minutes"],
        tat_definition=LAB_FIRST,
        dimensions=["lab_priority"],
        audience="public",
    )
    i_stat = next(r for r in internal["rows"] if r["dimensions"]["lab_priority"]["value"] == "STAT")
    p_stat = next(r for r in public["rows"] if r["dimensions"]["lab_priority"]["value"] == "STAT")
    assert i_stat["values"]["tat_eligible_volume"]["value"] == 5  # internal: not suppressed
    for metric in ("tat_eligible_volume", "tat_median_minutes"):
        cell = p_stat["values"][metric]
        assert (cell["value"], cell["n"], cell["status"], cell["display"]) == (
            None,
            None,
            "suppressed",
            "Suppressed",
        )
    p_nr = next(r for r in public["rows"] if r["dimensions"]["lab_priority"]["value"] == "NOT_RECORDED")
    assert p_nr["values"]["tat_eligible_volume"]["value"] == 0  # zero is shown
    # The withheld cells carry no number at all, not even a bound.
    assert set(p_stat["values"]["tat_median_minutes"]) == {"value", "n", "status", "display"}


def test_public_rates_with_small_numerators_are_suppressed(engine):
    r = q(
        engine,
        metrics=["tat_exclusion_rate"],
        tat_definition=LAB_FIRST,
        dimensions=["lab_priority"],
        audience="public",
    )
    cells = [row["values"]["tat_exclusion_rate"] for row in r["rows"]]
    assert all(c["status"] in ("suppressed", "no_data") for c in cells)
    assert any(c["status"] == "suppressed" for c in cells)


def test_whole_definition_accounting_is_shown_and_marked(engine):
    r = q(engine, metrics=["tat_exclusion_rate"], tat_definition=LAB_FIRST, audience="public")
    cell = r["rows"][0]["values"]["tat_exclusion_rate"]
    assert cell["status"] == "ok" and cell["disclosure"] == "accounting"
    # A filter turns accounting into a patient-attribute slice: no exemption.
    f = q(
        engine,
        metrics=["tat_exclusion_rate"],
        tat_definition=LAB_FIRST,
        filters={"lab_priority": ["STAT"]},
        audience="public",
    )
    assert "disclosure" not in f["rows"][0]["values"]["tat_exclusion_rate"]


def test_internal_small_n_is_flagged_not_hidden(engine):
    r = q(engine, metrics=["tat_p90_minutes"], tat_definition=ED_LOS)
    cell = r["rows"][0]["values"]["tat_p90_minutes"]
    assert (cell["value"], cell["status"]) == (618.0, "below_display_min_n")


def test_pipeline_metadata_is_not_suppressed(engine):
    r = q(
        engine,
        metrics=["pipeline_tests_failed", "pipeline_relation_rows"],
        dimensions=["pipeline_layer"],
        audience="public",
    )
    statuses = {c["status"] for row in r["rows"] for c in row["values"].values()}
    assert "suppressed" not in statuses


def test_public_ordering_does_not_reveal_suppressed_rank(engine):
    r = q(
        engine,
        metrics=["tat_median_minutes"],
        tat_definition="LAB_RESULT_COLLECT_TO_AVAILABLE",
        dimensions=["lab_test"],
        order_by={"by": "tat_median_minutes", "direction": "desc"},
        audience="public",
    )
    cells = [row["values"]["tat_median_minutes"] for row in r["rows"]]
    assert any(c["status"] == "suppressed" for c in cells)
    shown = [c["value"] is not None for c in cells]
    assert shown == sorted(shown, reverse=True)  # every ranked row before every withheld/empty row
    # Rows without a value follow in category order, so their position says nothing of their rank.
    rows = zip(r["rows"], shown, strict=True)
    tail = [row["dimensions"]["lab_test"]["label"] for row, ok in rows if not ok]
    assert len(tail) > 1


def test_every_result_carries_tier_and_limitations(engine):
    r = q(engine, metrics=["ed_visit_volume"], dimensions=["shift"])
    assert r["data_tier"]["code"] == "synthetic_fixture"
    assert r["data_tier"]["label"] == "Synthetic test fixture · not real data"
    assert r["limitations"][0]["source"] == "data_tier"
    assert r["interpretation"]["not_allowed"]
    assert r["generated_from"]["dbt_invocation_id"]


def test_credentialed_tier_is_never_served_publicly(fixture_build):
    with AnalyticsEngine(fixture_build["db"]) as eng:
        eng.data_tier()
        eng._tier = "credentialed_full"
        with pytest.raises(AnalyticsError) as exc:
            eng.query({"metrics": ["ed_visit_volume"], "audience": "public"})
        assert exc.value.code == "not_public"
        assert eng.query({"metrics": ["ed_visit_volume"]})["data_tier"]["label"].startswith("Credentialed")


def test_query_id_is_deterministic(engine):
    a = q(
        engine, metrics=["tat_median_minutes"], tat_definition=LAB_FIRST, filters={"lab_priority": ["STAT"]}
    )
    b = q(engine, metrics=["tat_median_minutes"], tat_definition=LAB_FIRST, filters={"lab_priority": "STAT"})
    assert a["query_id"] == b["query_id"]


def test_histogram_bands_cover_eligible_rows(engine):
    r = q(engine, metrics=["tat_eligible_volume"], tat_definition=ED_LOS, dimensions=["duration_bin"])
    assert sum(row["values"]["tat_eligible_volume"]["value"] for row in r["rows"]) == 8
    assert r["rows"][0]["dimensions"]["duration_bin"]["label"].endswith("min")


# ----------------------------------------------------------------------------- evidence
def test_evidence_objects_cite_their_query(engine):
    r = q(
        engine,
        metrics=["tat_median_minutes"],
        tat_definition=LAB_FIRST,
        dimensions=["lab_priority"],
        compare_to_target=True,
    )
    ev = evidence_from_result(r)
    stat = next(e for e in ev if e["dimensions"] == {"lab_priority": "STAT"})
    assert stat["source_query_id"] == r["query_id"]
    assert stat["sample_size"] == 5 and stat["value"] == 40.0
    assert "n = 5" in stat["finding"] and "DEMO_LAB_FIRST_STAT" in stat["finding"]
    assert stat["stability"] == "unstable_small_n"
    assert set(stat) >= {
        "finding",
        "metric",
        "value",
        "comparison",
        "dimensions",
        "sample_size",
        "quality_context",
        "limitations",
        "source_query_id",
        "data_tier",
    }


def test_no_evidence_from_suppressed_cells(engine):
    r = q(
        engine,
        metrics=["tat_median_minutes"],
        tat_definition=LAB_FIRST,
        dimensions=["lab_priority"],
        audience="public",
    )
    assert evidence_from_result(r) == []
