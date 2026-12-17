"""End-to-end tests on the synthetic fixtures (data/fixtures/synthetic/README.md).

source -> staging -> intermediate/event model -> fact -> tests, with exact expectations.
"""

from __future__ import annotations

import pytest

FACT = "main_core.fct_turnaround_times"


def _one(con, sql: str):
    return con.execute(sql).fetchall()[0]


def test_dbt_build_has_no_errors_and_only_expected_warnings(fixture_build):
    results = fixture_build["run_results"]["results"]
    statuses = {r["unique_id"].split(".")[2]: r["status"] for r in results}
    assert not [k for k, s in statuses.items() if s in ("error", "fail", "skipped")]
    warned = sorted(k for k, s in statuses.items() if s == "warn")
    # Each planted data defect is detected by its test (and none is silently dropped).
    assert warned == [
        "assert_ambiguous_ed_stay_matches",
        "assert_ed_outtime_not_before_intime",
        "assert_lab_no_duplicate_specimen_item",
        "assert_lab_storetime_not_before_charttime",
    ]
    unit_tests = [r for r in results if r["unique_id"].startswith("unit_test.")]
    assert len(unit_tests) == 2 and all(r["status"] == "pass" for r in unit_tests)


def test_no_rows_lost_between_raw_and_staging(fixture_db):
    rows = fixture_db.execute(
        "select source_table, raw_rows, staged_rows, rows_lost "
        "from main_ops.ops_source_reconciliation"
    ).fetchall()
    assert len(rows) == 7
    assert all(r[1] == r[2] and r[3] == 0 for r in rows)


@pytest.mark.parametrize(
    ("definition", "population", "eligible", "reasons"),
    [
        ("ED_ARRIVAL_TO_DEPARTURE", 7, 6, {"negative_duration": 1}),
        ("LAB_COLLECT_TO_FIRST_RESULT", 10, 7,
         {"missing_end_timestamp": 1, "negative_duration": 1, "point_of_care_like": 1}),
    ],
)
def test_population_reconciles_to_eligible_plus_excluded(
    fixture_db, definition, population, eligible, reasons
):
    rows = fixture_db.execute(
        "select outcome, exclusion_reason, row_count, population_rows, eligible_rows, "
        "excluded_rows, expected_population_rows from main_ops.ops_tat_reconciliation "
        "where tat_definition_code = ?",
        [definition],
    ).fetchall()
    assert {r[3] for r in rows} == {population}
    assert {r[6] for r in rows} == {population}
    assert {r[4] for r in rows} == {eligible}
    assert {r[1]: r[2] for r in rows if r[0] == "excluded"} == reasons
    assert sum(r[2] for r in rows) == population


def test_exclusion_reasons_on_the_right_workflows(fixture_db):
    got = dict(
        fixture_db.execute(
            f"select workflow_id, exclusion_reason from {FACT} where not is_tat_eligible"
        ).fetchall()
    )
    assert got == {
        1003: "negative_duration",
        7003: "missing_end_timestamp",
        7006: "point_of_care_like",
        7007: "negative_duration",
    }


def test_flags_keep_rows_eligible(fixture_db):
    rows = {
        r[0]: r[1:]
        for r in fixture_db.execute(
            f"select workflow_id, is_tat_eligible, is_zero_duration, exceeds_review_threshold, "
            f"has_partial_missing_storetime, has_duplicate_specimen_item, tat_minutes "
            f"from {FACT} where workflow_type = 'LAB_SPECIMEN'"
        ).fetchall()
    }
    assert rows[7008][:2] == (True, True)          # zero duration: kept, flagged
    assert rows[7010][0] and rows[7010][2]          # 8 days: kept, flagged for review
    assert rows[7009][0] and rows[7009][3]          # partial storetime: kept, flagged
    assert rows[7005][0] and rows[7005][4]          # duplicate result row: kept, flagged
    assert rows[7005][5] == 90                      # ...and its TAT is counted once


def test_ambiguous_specimen_is_flagged_and_unassigned(fixture_db):
    status, stay, n = _one(
        fixture_db,
        "select ed_attribution_status, ed_stay_id, n_matching_ed_stays "
        "from main_intermediate.int_lab_specimens__ed_attributed where specimen_id = 7004",
    )
    assert (status, stay, n) == ("ambiguous_stay_match", None, 2)
    eligible, tat = _one(
        fixture_db, f"select is_tat_eligible, tat_minutes from {FACT} where workflow_id = 7004"
    )
    assert eligible and tat == 45  # attribution ambiguity does not affect TAT eligibility


def test_event_model_preserves_source_semantics(fixture_db):
    rows = fixture_db.execute(
        "select canonical_event, source_event_type, source_table, source_column, count(*) "
        "from main_intermediate.int_workflow_events__unioned group by all order by 1"
    ).fetchall()
    assert rows == [
        ("ED_ARRIVED", "edstays.intime", "mimic_ed.edstays", "intime", 7),
        ("ED_DEPARTED", "edstays.outtime", "mimic_ed.edstays", "outtime", 7),
        ("LAB_RESULT_AVAILABLE", "labevents.storetime", "mimic_hosp.labevents", "storetime", 11),
        ("LAB_SPECIMEN_COLLECTED", "labevents.charttime", "mimic_hosp.labevents", "charttime", 14),
    ]


@pytest.mark.parametrize(
    ("definition", "n", "median", "p90"),
    [
        ("ED_ARRIVAL_TO_DEPARTURE", 6, 300.0, 480.0),
        ("LAB_COLLECT_TO_FIRST_RESULT", 7, 75.0, 4680.0),
    ],
)
def test_median_and_p90_from_eligible_detail_rows(fixture_db, definition, n, median, p90):
    got = fixture_db.execute(
        f"select count(*), quantile_cont(tat_minutes, 0.5), quantile_cont(tat_minutes, 0.9) "
        f"from {FACT} where is_tat_eligible and tat_definition_code = ?",
        [definition],
    ).fetchall()[0]
    assert got[0] == n
    assert got[1] == pytest.approx(median)
    assert got[2] == pytest.approx(p90)


def test_percentiles_at_a_finer_grain_come_from_detail_rows(fixture_db):
    rows = dict(
        (r[0], r[1])
        for r in fixture_db.execute(
            f"select lab_priority, quantile_cont(tat_minutes, 0.5) from {FACT} "
            "where is_tat_eligible and tat_definition_code = 'LAB_COLLECT_TO_FIRST_RESULT' "
            "group by lab_priority"
        ).fetchall()
    )
    assert rows == {"STAT": 37.5, "ROUTINE": 90.0}


def test_hour_of_day_is_the_start_event_hour(fixture_db):
    assert _one(fixture_db, f"select start_hour_of_day from {FACT} where workflow_id = 1002") == (22,)
