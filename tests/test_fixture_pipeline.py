"""End-to-end tests on the synthetic fixtures (data/fixtures/synthetic/README.md).

source -> staging -> intermediate/event model -> interval engine -> dimensions and facts
-> ops marts -> tests, with exact hand-computed expectations.
"""

from __future__ import annotations

import pytest

FACT = "main_core.fct_turnaround_times"


def _one(con, sql: str, params=None):
    return con.execute(sql, params or []).fetchall()[0]


def _eligible(con, definition: str) -> dict[int, float]:
    return dict(con.execute(
        f"select workflow_id, tat_minutes from {FACT} "
        "where is_tat_eligible and tat_definition_code = ?", [definition]).fetchall())


# ------------------------------------------------------------------ build and lineage
def test_dbt_build_has_no_errors_and_only_expected_warnings(fixture_build):
    results = fixture_build["node_results"]
    assert not [r for r in results if r[3] in ("error", "fail", "skipped")]
    warned = sorted({r[1] for r in results if r[3] == "warn"})
    # Each planted data defect is detected by its test (and none is silently dropped).
    assert warned == [
        "assert_admittime_within_ed_stay",
        "assert_ambiguous_care_unit_matches",
        "assert_ambiguous_ed_stay_matches",
        "assert_ed_outtime_not_before_intime",
        "assert_hadm_disposition_mismatch",
        "assert_lab_no_duplicate_specimen_item",
        "assert_lab_storetime_not_before_charttime",
        "assert_pyxis_charted_outside_stay",
    ]
    unit_tests = {r[0] for r in results if r[2] == "unit_test" and r[3] == "pass"}
    assert len(unit_tests) == 3
    final = fixture_build["status_run_results"]["results"]
    assert final and all(r["status"] in ("success", "pass") for r in final)


def test_no_rows_lost_between_raw_and_staging(fixture_db):
    rows = fixture_db.execute(
        "select source_table, raw_rows, staged_rows, rows_lost "
        "from main_ops.ops_source_reconciliation"
    ).fetchall()
    assert len(rows) == 8
    assert all(r[1] == r[2] and r[3] == 0 for r in rows)


def test_every_entity_reaches_its_fact_once(fixture_db):
    assert _one(fixture_db, "select count(*) from main_core.fct_ed_visits") == (9,)
    assert _one(fixture_db, "select count(*) from main_core.fct_lab_specimens") == (11,)
    assert _one(fixture_db, "select count(*) from main_core.fct_lab_results") == (15,)


# ------------------------------------------------------------------ reconciliation
@pytest.mark.parametrize(
    ("definition", "population", "eligible", "out_of_population", "reasons"),
    [
        ("ED_ARRIVAL_TO_DEPARTURE", 9, 8, 0, {"negative_duration": 1}),
        ("ED_ARRIVAL_TO_ADMISSION", 3, 2, 6, {"negative_duration": 1}),
        ("ED_ADMISSION_TO_DEPARTURE", 3, 3, 6, {}),
        ("ED_ARRIVAL_TO_FIRST_LAB_COLLECTION", 5, 5, 4, {}),
        ("ED_ARRIVAL_TO_FIRST_PYXIS_MED_CHART", 3, 3, 6, {}),
        ("LAB_COLLECT_TO_FIRST_RESULT", 11, 8, 0,
         {"missing_end_timestamp": 1, "negative_duration": 1, "point_of_care_like": 1}),
        ("LAB_COLLECT_TO_LAST_RESULT", 11, 7, 0,
         {"incomplete_result_set": 1, "missing_end_timestamp": 1, "negative_duration": 1,
          "point_of_care_like": 1}),
        ("LAB_FIRST_TO_LAST_RESULT", 11, 8, 0,
         {"incomplete_result_set": 1, "missing_start_timestamp": 1, "point_of_care_like": 1}),
        ("LAB_RESULT_COLLECT_TO_AVAILABLE", 15, 10, 0,
         {"missing_end_timestamp": 3, "negative_duration": 1, "point_of_care_like": 1}),
    ],
)
def test_population_reconciles_to_eligible_plus_excluded(
    fixture_db, definition, population, eligible, out_of_population, reasons
):
    rows = fixture_db.execute(
        "select outcome, exclusion_reason, row_count, population_rows, eligible_rows, "
        "expected_population_rows, out_of_population_rows "
        "from main_ops.ops_tat_reconciliation where tat_definition_code = ?",
        [definition],
    ).fetchall()
    assert {r[3] for r in rows} == {population}
    assert {r[5] for r in rows} == {population}
    assert {r[4] for r in rows} == {eligible}
    assert {r[6] for r in rows} == {out_of_population}
    assert {r[1]: r[2] for r in rows if r[0] == "excluded"} == reasons
    assert sum(r[2] for r in rows) == population


def test_population_funnel_traces_source_to_eligible(fixture_db):
    steps = fixture_db.execute(
        "select step_code, row_count from main_ops.ops_tat_population_funnel "
        "where tat_definition_code = 'ED_ARRIVAL_TO_ADMISSION' order by step_order"
    ).fetchall()
    assert steps == [("source_rows", 9), ("staged_rows", 9), ("workflow_instances", 9),
                     ("out_of_population", 6), ("in_population", 3), ("excluded", 1),
                     ("eligible", 2)]


# ------------------------------------------------------------------ TAT values
@pytest.mark.parametrize(
    ("definition", "expected"),
    [
        ("ED_ARRIVAL_TO_DEPARTURE",
         {1001: 240, 1002: 150, 1004: 360, 1005: 360, 1006: 60, 1007: 600, 1008: 240, 1009: 660}),
        ("ED_ARRIVAL_TO_ADMISSION", {1001: 180, 1007: 480}),
        ("ED_ADMISSION_TO_DEPARTURE", {1001: 60, 1007: 120, 1008: 300}),
        ("ED_ARRIVAL_TO_FIRST_LAB_COLLECTION", {1001: 30, 1002: 30, 1004: 60, 1006: 30, 1007: 60}),
        ("ED_ARRIVAL_TO_FIRST_PYXIS_MED_CHART", {1001: 45, 1002: 45, 1004: 10}),
        ("LAB_COLLECT_TO_FIRST_RESULT",
         {7001: 30, 7002: 75, 7004: 45, 7005: 90, 7008: 0, 7009: 120, 7010: 11520, 7011: 40}),
        ("LAB_COLLECT_TO_LAST_RESULT",
         {7001: 40, 7002: 75, 7004: 45, 7005: 90, 7008: 0, 7010: 11520, 7011: 40}),
        ("LAB_FIRST_TO_LAST_RESULT",
         {7001: 10, 7002: 0, 7004: 0, 7005: 0, 7007: 0, 7008: 0, 7010: 0, 7011: 0}),
        ("LAB_RESULT_COLLECT_TO_AVAILABLE",
         {1: 40, 2: 30, 3: 75, 6: 45, 7: 90, 8: 90, 11: 0, 12: 120, 14: 11520, 15: 40}),
    ],
)
def test_eligible_durations_per_definition(fixture_db, definition, expected):
    assert _eligible(fixture_db, definition) == expected


def test_exclusion_reasons_on_the_right_workflows(fixture_db):
    got = {
        (r[0], r[1]): r[2]
        for r in fixture_db.execute(
            f"select tat_definition_code, workflow_id, exclusion_reason from {FACT} "
            "where not is_tat_eligible"
        ).fetchall()
    }
    assert got == {
        ("ED_ARRIVAL_TO_DEPARTURE", 1003): "negative_duration",
        ("ED_ARRIVAL_TO_ADMISSION", 1008): "negative_duration",
        ("LAB_COLLECT_TO_FIRST_RESULT", 7003): "missing_end_timestamp",
        ("LAB_COLLECT_TO_FIRST_RESULT", 7006): "point_of_care_like",
        ("LAB_COLLECT_TO_FIRST_RESULT", 7007): "negative_duration",
        ("LAB_COLLECT_TO_LAST_RESULT", 7003): "missing_end_timestamp",
        ("LAB_COLLECT_TO_LAST_RESULT", 7006): "point_of_care_like",
        ("LAB_COLLECT_TO_LAST_RESULT", 7007): "negative_duration",
        ("LAB_COLLECT_TO_LAST_RESULT", 7009): "incomplete_result_set",
        ("LAB_FIRST_TO_LAST_RESULT", 7003): "missing_start_timestamp",
        ("LAB_FIRST_TO_LAST_RESULT", 7006): "point_of_care_like",
        ("LAB_FIRST_TO_LAST_RESULT", 7009): "incomplete_result_set",
        ("LAB_RESULT_COLLECT_TO_AVAILABLE", 4): "missing_end_timestamp",
        ("LAB_RESULT_COLLECT_TO_AVAILABLE", 5): "missing_end_timestamp",
        ("LAB_RESULT_COLLECT_TO_AVAILABLE", 9): "point_of_care_like",
        ("LAB_RESULT_COLLECT_TO_AVAILABLE", 10): "negative_duration",
        ("LAB_RESULT_COLLECT_TO_AVAILABLE", 13): "missing_end_timestamp",
    }


def test_flags_keep_rows_eligible(fixture_db):
    rows = {
        r[0]: r[1:]
        for r in fixture_db.execute(
            f"select workflow_id, is_tat_eligible, is_zero_duration_flagged, "
            f"exceeds_review_threshold, has_partial_missing_storetime, "
            f"has_duplicate_specimen_item, tat_minutes from {FACT} "
            f"where tat_definition_code = 'LAB_COLLECT_TO_FIRST_RESULT'"
        ).fetchall()
    }
    assert rows[7008][:2] == (True, True)          # zero duration: kept, flagged
    assert rows[7010][0] and rows[7010][2]          # 8 days: kept, flagged for review
    assert rows[7009][0] and rows[7009][3]          # partial storetime: kept, flagged
    assert rows[7005][0] and rows[7005][4]          # duplicate result row: kept, flagged
    assert rows[7005][5] == 90                      # ...and its TAT is counted once


def test_zero_spread_is_not_flagged_when_definition_says_so(fixture_db):
    flagged = _one(fixture_db, f"select count(*) filter (where is_zero_duration_flagged), "
                   f"count(*) filter (where is_zero_duration) from {FACT} "
                   "where tat_definition_code = 'LAB_FIRST_TO_LAST_RESULT'")
    assert flagged == (0, 7)


# ------------------------------------------------------------------ partial specimens
def test_partial_specimen_rule_is_explicit(fixture_db):
    status = dict(fixture_db.execute(
        "select specimen_id, result_completeness_status from main_core.fct_lab_specimens"
    ).fetchall())
    assert status[7009] == "partial" and status[7003] == "none"
    assert {k for k, v in status.items() if v == "complete"} == {
        7001, 7002, 7004, 7005, 7006, 7007, 7008, 7010, 7011}
    row = _one(fixture_db,
               "select collect_to_first_result_outcome, collect_to_first_result_minutes, "
               "collect_to_last_result_outcome, collect_to_last_result_exclusion_reason, "
               "collect_to_last_result_minutes from main_core.fct_lab_specimens "
               "where specimen_id = 7009")
    # first result: observed and real -> eligible; last result: unknown -> excluded
    assert row == ("eligible", 120, "excluded", "incomplete_result_set", None)


# ------------------------------------------------------------------ ED linkages
def test_first_lab_in_ed_linkage(fixture_db):
    rows = {
        r[0]: r[1:]
        for r in fixture_db.execute(
            "select stay_id, n_attributed_specimens, first_lab_specimen_id "
            "from main_intermediate.int_ed_stays__first_lab_collection"
        ).fetchall()
    }
    assert rows[1001] == (2, 7001)    # 7001 08:30 and 7011 at the 12:00 boundary
    assert rows[1004] == (1, 7005)    # 7004 is ambiguous (stays 1004/1005): excluded
    assert rows[1005] == (0, None)    # only candidate was ambiguous -> not in population
    assert rows[1003] == (0, None)


def test_ambiguous_specimen_is_flagged_and_unassigned(fixture_db):
    status, stay, n = _one(
        fixture_db,
        "select ed_attribution_status, ed_stay_id, n_matching_ed_stays "
        "from main_intermediate.int_lab_specimens__ed_attributed where specimen_id = 7004",
    )
    assert (status, stay, n) == ("ambiguous_stay_match", None, 2)
    eligible, tat = _one(
        fixture_db, f"select is_tat_eligible, tat_minutes from {FACT} "
        "where workflow_id = 7004 and tat_definition_code = 'LAB_COLLECT_TO_FIRST_RESULT'"
    )
    assert eligible and tat == 45  # attribution ambiguity does not affect lab TAT


def test_pyxis_milestone_uses_charting_inside_the_stay_only(fixture_db):
    rows = {
        r[0]: r[1:]
        for r in fixture_db.execute(
            "select stay_id, n_pyxis_rows, n_pyxis_rows_within_stay, n_pyxis_rows_outside_stay, "
            "arrival_to_first_pyxis_chart_outcome from main_core.fct_ed_visits"
        ).fetchall()
    }
    assert rows[1002] == (2, 1, 1, "eligible")       # 22:00 before arrival is not used
    assert rows[1007] == (1, 0, 1, "not_in_population")
    assert rows[1003] == (0, 0, 0, "not_in_population")


def test_dispensing_record_is_never_called_administration(fixture_db):
    names = fixture_db.execute(
        "select canonical_event from main_intermediate.int_workflow_events__unioned "
        "union select display_name from main_core.dim_tat_definition "
        "union select tat_definition_code from main_core.dim_tat_definition"
    ).fetchall()
    assert not [n for (n,) in names if "administ" in n.lower()]


def test_admitted_population_does_not_assume_admission_from_hadm(fixture_db):
    rows = {
        r[0]: r[1:]
        for r in fixture_db.execute(
            "select stay_id, is_in_admitted_population, is_hadm_disposition_mismatch, "
            "arrival_to_admission_outcome, admission_to_departure_minutes "
            "from main_core.fct_ed_visits where has_hadm_id"
        ).fetchall()
    }
    assert rows == {
        1001: (True, False, "eligible", 60),
        1007: (True, False, "eligible", 120),
        1008: (True, False, "excluded", 300),       # admittime before arrival
        1009: (False, True, "not_in_population", None),  # observation stay sent home
    }


# ------------------------------------------------------------------ care unit
def test_care_unit_attribution(fixture_db):
    rows = dict(
        fixture_db.execute(
            "select f.specimen_id, d.care_unit_name from main_core.fct_lab_specimens f "
            "join main_core.dim_care_unit d using (care_unit_key)"
        ).fetchall()
    )
    unattributed = "Unattributed (no matching transfer interval)"
    assert rows == {
        7001: "Emergency Department", 7002: "Medicine", 7003: unattributed,
        7004: "Ambiguous (overlapping transfer intervals)", 7005: "Emergency Department",
        7006: unattributed, 7007: "Emergency Department", 7008: "Emergency Department",
        7009: unattributed, 7010: unattributed, 7011: "Medicine",
    }


def test_care_unit_differs_from_ed_attribution_at_the_boundary(fixture_db):
    # 7011 is collected at 12:00: the end of ED stay 1001 (closed window -> ED stay) and
    # the moment of the move to Medicine (half-open ADT interval -> Medicine).
    row = _one(fixture_db,
               "select f.ed_stay_id, f.ed_attribution_status, d.care_unit_name "
               "from main_core.fct_lab_specimens f join main_core.dim_care_unit d "
               "using (care_unit_key) where specimen_id = 7011")
    assert row == (1001, "attributed", "Medicine")


# ------------------------------------------------------------------ stages
def test_stage_durations_add_up_on_complete_paths(fixture_db):
    rows = fixture_db.execute(
        "select pathway_code, workflow_id, sum(stage_minutes), any_value(path_total_minutes) "
        "from main_core.fct_workflow_stage_durations where is_complete_path group by 1, 2"
    ).fetchall()
    complete = {(r[0], r[1]) for r in rows}
    assert complete == {("ED_ADMITTED_PATHWAY", 1001), ("ED_ADMITTED_PATHWAY", 1007)} | {
        ("LAB_SPECIMEN_RESULT_PATHWAY", s)
        for s in (7001, 7002, 7004, 7005, 7008, 7010, 7011)}
    assert all(r[2] == pytest.approx(r[3]) for r in rows)


def test_stage_means_decompose_the_mean_total(fixture_db):
    stage_means = dict(fixture_db.execute(
        "select stage_code, avg(stage_minutes) from main_core.fct_workflow_stage_durations "
        "where is_complete_path and pathway_code = 'ED_ADMITTED_PATHWAY' group by 1"
    ).fetchall())
    total = _one(fixture_db,
                 "select avg(path_total_minutes) from main_core.fct_workflow_stage_durations "
                 "where is_complete_path and stage_code = 'ED_STAGE_ARRIVAL_TO_ADMISSION'")[0]
    assert stage_means == {"ED_STAGE_ARRIVAL_TO_ADMISSION": 330,
                           "ED_STAGE_ADMISSION_TO_DEPARTURE": 90}
    assert sum(stage_means.values()) == pytest.approx(total) == 420


# ------------------------------------------------------------------ targets
def test_target_bands_and_labels(fixture_db):
    got = dict(
        ((r[0], r[1]), r[2])
        for r in fixture_db.execute(
            f"select target_code, target_band, count(*) from {FACT} "
            "where is_tat_eligible and target_code is not null group by all"
        ).fetchall()
    )
    assert got[("DEMO_ED_LOS", "within_target")] == 4
    assert got[("DEMO_ED_LOS", "approaching_target")] == 2      # exactly 360 = threshold
    assert got[("DEMO_ED_LOS", "outside_target")] == 2
    assert got[("DEMO_LAB_FIRST_STAT", "within_target")] == 4
    assert got[("DEMO_LAB_FIRST_STAT", "outside_target")] == 1
    assert got[("DEMO_LAB_FIRST_ROUTINE", "within_target")] == 2
    assert got[("DEMO_LAB_FIRST_ROUTINE", "outside_target")] == 1
    types = fixture_db.execute(f"select distinct target_type from {FACT} "
                               "where target_type is not null").fetchall()
    assert types == [("demo_target",)]


# ------------------------------------------------------------------ event model
def test_event_model_preserves_source_semantics(fixture_db):
    rows = fixture_db.execute(
        "select workflow_type, canonical_event, source_event_type, count(*) "
        "from main_intermediate.int_workflow_events__unioned group by all order by 1, 2"
    ).fetchall()
    assert rows == [
        ("ED_VISIT", "ED_ARRIVED", "edstays.intime", 9),
        ("ED_VISIT", "ED_DEPARTED", "edstays.outtime", 9),
        ("ED_VISIT", "ED_LAB_SPECIMEN_COLLECTED", "labevents.charttime", 11),
        ("ED_VISIT", "ED_PYXIS_MED_CHARTED", "pyxis.charttime", 4),
        ("ED_VISIT", "HOSP_ADMITTED", "admissions.admittime", 4),
        ("LAB_RESULT", "LAB_RESULT_AVAILABLE", "labevents.storetime", 12),
        ("LAB_RESULT", "LAB_SPECIMEN_COLLECTED", "labevents.charttime", 15),
        ("LAB_SPECIMEN", "LAB_RESULT_AVAILABLE", "labevents.storetime", 12),
        ("LAB_SPECIMEN", "LAB_SPECIMEN_COLLECTED", "labevents.charttime", 15),
    ]


# ------------------------------------------------------------------ percentiles
@pytest.mark.parametrize(
    ("definition", "n", "median", "p90"),
    [
        ("ED_ARRIVAL_TO_DEPARTURE", 8, 300.0, 618.0),
        ("LAB_COLLECT_TO_FIRST_RESULT", 8, 60.0, 3540.0),
    ],
)
def test_median_and_p90_from_eligible_detail_rows(fixture_db, definition, n, median, p90):
    got = _one(
        fixture_db,
        f"select count(*), quantile_cont(tat_minutes, 0.5), quantile_cont(tat_minutes, 0.9) "
        f"from {FACT} where is_tat_eligible and tat_definition_code = ?",
        [definition],
    )
    assert got[0] == n
    assert got[1] == pytest.approx(median)
    assert got[2] == pytest.approx(p90)


def test_percentiles_at_a_finer_grain_come_from_detail_rows(fixture_db):
    rows = dict(
        fixture_db.execute(
            f"select lab_priority_key, quantile_cont(tat_minutes, 0.5) from {FACT} "
            "where is_tat_eligible and tat_definition_code = 'LAB_COLLECT_TO_FIRST_RESULT' "
            "group by lab_priority_key"
        ).fetchall()
    )
    assert rows == {"STAT": 40.0, "ROUTINE": 90.0}


# ------------------------------------------------------------------ dimensions
def test_hour_of_day_is_the_start_event_hour(fixture_db):
    assert _one(fixture_db, f"select start_hour_of_day from {FACT} where workflow_id = 1002 "
                "and tat_definition_code = 'ED_ARRIVAL_TO_DEPARTURE'") == (22,)


def test_time_of_day_dimension_shifts_and_day_parts(fixture_db):
    rows = {r[0]: r[1:] for r in fixture_db.execute(
        "select hour_of_day, shift_code, day_part_code, hour_label "
        "from main_core.dim_time_of_day").fetchall()}
    assert sorted(rows) == list(range(24))
    assert rows[6] == ("NIGHT", "MORNING", "06:00-06:59")
    assert rows[7][0] == "DAY" and rows[15][0] == "EVENING" and rows[23][0] == "NIGHT"
    assert rows[0] == ("NIGHT", "OVERNIGHT", "00:00-00:59")


def test_dimension_keys_resolve(fixture_db):
    assert _one(fixture_db, "select count(*) from main_core.fct_ed_visits f "
                "left join main_core.dim_acuity a using (acuity_key) "
                "where a.acuity_key is null") == (0,)
    assert _one(fixture_db, "select acuity_key from main_core.fct_ed_visits "
                "where stay_id = 1006") == ("NOT_RECORDED",)


def test_no_calendar_columns_in_analytical_layers(fixture_db):
    bad = fixture_db.execute(
        "select table_schema, table_name, column_name from information_schema.columns "
        "where (table_schema like '%core' or table_schema like '%ops' "
        "or table_schema like '%intermediate') and (data_type = 'DATE' or regexp_matches("
        "lower(column_name), '(date|weekday|week|month|quarter|season|year|calendar)'))"
    ).fetchall()
    assert bad == []


# ------------------------------------------------------------------ ops marts
def test_data_quality_flags_report_zero_and_nonzero_counts(fixture_db):
    rows = {(r[0], r[1]): r[2:] for r in fixture_db.execute(
        "select reason_code, scope_code, flagged_rows, base_rows "
        "from main_ops.ops_data_quality_flags").fetchall()}
    assert rows[("pyxis_outside_stay_window", "mimic_ed.pyxis")] == (2, 6)
    assert rows[("hadm_disposition_mismatch", "ED_VISIT")] == (1, 4)
    assert rows[("ambiguous_care_unit_match", "LAB_SPECIMEN")] == (1, 11)
    assert rows[("partial_results_missing_storetime", "LAB_SPECIMEN")] == (1, 11)
    assert rows[("incomplete_result_set", "LAB_COLLECT_TO_LAST_RESULT")] == (1, 11)
    assert rows[("zero_duration", "ED_ARRIVAL_TO_DEPARTURE")] == (0, 8)


def test_pipeline_status_mart(fixture_db):
    rows = {r[0]: r[1:] for r in fixture_db.execute(
        "select node_name, layer, row_count, eligible_rows, excluded_rows, build_status, "
        "n_tests_failed, data_tier from main_ops.mart_pipeline_status").fetchall()}
    assert rows["fct_turnaround_times"] == ("core", 71, 54, 17, "success", 0,
                                            "synthetic_fixture")
    assert rows["labevents"][:2] == ("raw", 15)
    assert {v[0] for v in rows.values()} == {"raw", "config", "staging", "intermediate",
                                            "core", "ops"}
    assert all(v[5] == 0 for v in rows.values())
