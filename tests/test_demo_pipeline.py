"""Checks on the open MIMIC demo build (skipped when the demo warehouse is absent).

The demo files are pinned by SHA-256, so these counts are stable. ED LOS and lab
first-result values match the Phase 1 profiling in docs/dataset-selection.md; the
Phase 3 values are documented in docs/metrics.md.
"""

from __future__ import annotations

import pytest

pytestmark = pytest.mark.demo

FACT = "main_core.fct_turnaround_times"


def test_demo_reconciliation(demo_db):
    rows = demo_db.execute(
        "select tat_definition_code, outcome, exclusion_reason, row_count, population_rows, "
        "expected_population_rows, out_of_population_rows "
        "from main_ops.ops_tat_reconciliation order by all"
    ).fetchall()
    assert rows == [
        ("ED_ADMISSION_TO_DEPARTURE", "eligible", None, 150, 150, 150, 72),
        ("ED_ARRIVAL_TO_ADMISSION", "eligible", None, 149, 150, 150, 72),
        ("ED_ARRIVAL_TO_ADMISSION", "excluded", "negative_duration", 1, 150, 150, 72),
        ("ED_ARRIVAL_TO_DEPARTURE", "eligible", None, 222, 222, 222, 0),
        ("ED_ARRIVAL_TO_FIRST_LAB_COLLECTION", "eligible", None, 203, 203, 203, 19),
        ("ED_ARRIVAL_TO_FIRST_PYXIS_MED_CHART", "eligible", None, 175, 175, 175, 47),
        ("LAB_COLLECT_TO_FIRST_RESULT", "eligible", None, 9202, 11122, 11122, 0),
        ("LAB_COLLECT_TO_FIRST_RESULT", "excluded", "missing_end_timestamp", 651, 11122, 11122, 0),
        ("LAB_COLLECT_TO_FIRST_RESULT", "excluded", "point_of_care_like", 1269, 11122, 11122, 0),
        ("LAB_COLLECT_TO_LAST_RESULT", "eligible", None, 9003, 11122, 11122, 0),
        ("LAB_COLLECT_TO_LAST_RESULT", "excluded", "incomplete_result_set", 199, 11122, 11122, 0),
        ("LAB_COLLECT_TO_LAST_RESULT", "excluded", "missing_end_timestamp", 651, 11122, 11122, 0),
        ("LAB_COLLECT_TO_LAST_RESULT", "excluded", "point_of_care_like", 1269, 11122, 11122, 0),
        ("LAB_FIRST_TO_LAST_RESULT", "eligible", None, 9003, 11122, 11122, 0),
        ("LAB_FIRST_TO_LAST_RESULT", "excluded", "incomplete_result_set", 199, 11122, 11122, 0),
        ("LAB_FIRST_TO_LAST_RESULT", "excluded", "missing_start_timestamp", 651, 11122, 11122, 0),
        ("LAB_FIRST_TO_LAST_RESULT", "excluded", "point_of_care_like", 1269, 11122, 11122, 0),
        ("LAB_RESULT_COLLECT_TO_AVAILABLE", "eligible", None, 97406, 107727, 107727, 0),
        ("LAB_RESULT_COLLECT_TO_AVAILABLE", "excluded", "missing_end_timestamp", 992,
         107727, 107727, 0),
        ("LAB_RESULT_COLLECT_TO_AVAILABLE", "excluded", "point_of_care_like", 9329,
         107727, 107727, 0),
    ]


def test_demo_no_rows_lost(demo_db):
    lost = demo_db.execute(
        "select sum(rows_lost), sum(raw_rows) from main_ops.ops_source_reconciliation"
    ).fetchall()[0]
    assert lost == (0, 222 + 222 + 1082 + 100 + 275 + 1190 + 107727 + 1622)


@pytest.mark.parametrize(
    ("definition", "n", "median", "p90"),
    [
        ("ED_ARRIVAL_TO_DEPARTURE", 222, 350.5, 943.2),            # = Phase 1
        ("ED_ARRIVAL_TO_ADMISSION", 149, 255.0, 613.6),
        ("ED_ADMISSION_TO_DEPARTURE", 150, 79.0, 143.5),
        ("ED_ARRIVAL_TO_FIRST_LAB_COLLECTION", 203, 50.0, 177.8),
        ("ED_ARRIVAL_TO_FIRST_PYXIS_MED_CHART", 175, 113.0, 305.6),
        ("LAB_COLLECT_TO_FIRST_RESULT", 9202, 66.0, 173.0),         # = Phase 2
        ("LAB_COLLECT_TO_LAST_RESULT", 9003, 74.0, 304.0),
        ("LAB_FIRST_TO_LAST_RESULT", 9003, 0.0, 69.0),
        ("LAB_RESULT_COLLECT_TO_AVAILABLE", 97406, 70.0, 189.0),
    ],
)
def test_demo_median_and_p90(demo_db, definition, n, median, p90):
    got = demo_db.execute(
        f"select count(*), quantile_cont(tat_minutes, .5), quantile_cont(tat_minutes, .9) "
        f"from {FACT} where is_tat_eligible and tat_definition_code = ?", [definition]
    ).fetchall()[0]
    assert got[0] == n
    assert got[1] == pytest.approx(median, abs=0.05)
    assert got[2] == pytest.approx(p90, abs=0.05)


def test_demo_ed_attribution_matches_phase1(demo_db):
    got = dict(
        demo_db.execute(
            "select ed_attribution_status, count(*) "
            "from main_intermediate.int_lab_specimens__ed_attributed group by 1"
        ).fetchall()
    )
    assert got == {"attributed": 1317, "no_matching_ed_stay": 9805}


def test_demo_care_unit_and_completeness(demo_db):
    care = dict(demo_db.execute(
        "select care_unit_attribution_status, count(*) from main_core.fct_lab_specimens "
        "group by 1").fetchall())
    assert care == {"attributed": 9486, "no_matching_transfer": 1636}
    completeness = dict(demo_db.execute(
        "select result_completeness_status, count(*) from main_core.fct_lab_specimens "
        "group by 1").fetchall())
    assert completeness == {"complete": 10272, "partial": 199, "none": 651}


def test_demo_quality_findings_are_surfaced(demo_db):
    rows = {(r[0], r[1]): r[2:] for r in demo_db.execute(
        "select reason_code, scope_code, flagged_rows, base_rows "
        "from main_ops.ops_data_quality_flags").fetchall()}
    assert rows[("pyxis_outside_stay_window", "mimic_ed.pyxis")] == (53, 1082)
    assert rows[("hadm_disposition_mismatch", "ED_VISIT")] == (22, 172)
    warned = sorted(r[0] for r in demo_db.execute(
        "select distinct node_name from raw_meta.dbt_node_results where status = 'warn'"
    ).fetchall())
    assert warned == ["assert_admittime_within_ed_stay", "assert_hadm_disposition_mismatch",
                      "assert_pyxis_charted_outside_stay"]


def test_demo_stage_means_decompose_but_medians_need_not(demo_db):
    rows = {r[0]: r[1:] for r in demo_db.execute(
        "select stage_code, avg(stage_minutes), avg(path_total_minutes), "
        "median(stage_minutes), median(path_total_minutes) "
        "from main_core.fct_workflow_stage_durations where is_complete_path group by 1"
    ).fetchall()}
    lab1, lab2 = rows["LAB_STAGE_COLLECT_TO_FIRST_RESULT"], rows["LAB_STAGE_FIRST_TO_LAST_RESULT"]
    assert lab1[0] + lab2[0] == pytest.approx(lab1[1])          # means add up
    assert lab1[2] + lab2[2] != lab1[3]                           # medians: 66 + 0 != 74
