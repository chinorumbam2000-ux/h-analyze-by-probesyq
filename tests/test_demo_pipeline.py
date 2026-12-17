"""Checks on the open MIMIC demo build (skipped when the demo warehouse is absent).

The demo files are pinned by SHA-256, so these counts are stable; they match the
Phase 1 profiling recorded in docs/dataset-selection.md.
"""

from __future__ import annotations

import pytest

pytestmark = pytest.mark.demo


def test_demo_reconciliation(demo_db):
    rows = demo_db.execute(
        "select tat_definition_code, outcome, exclusion_reason, row_count, population_rows, "
        "expected_population_rows from main_ops.ops_tat_reconciliation order by all"
    ).fetchall()
    assert rows == [
        ("ED_ARRIVAL_TO_DEPARTURE", "eligible", None, 222, 222, 222),
        ("LAB_COLLECT_TO_FIRST_RESULT", "eligible", None, 9202, 11122, 11122),
        ("LAB_COLLECT_TO_FIRST_RESULT", "excluded", "missing_end_timestamp", 651, 11122, 11122),
        ("LAB_COLLECT_TO_FIRST_RESULT", "excluded", "point_of_care_like", 1269, 11122, 11122),
    ]


def test_demo_no_rows_lost(demo_db):
    lost = demo_db.execute(
        "select sum(rows_lost), sum(raw_rows) from main_ops.ops_source_reconciliation"
    ).fetchall()[0]
    assert lost == (0, 222 + 222 + 100 + 275 + 1190 + 107727 + 1622)


def test_demo_ed_los_matches_phase1(demo_db):
    n, med, p90 = demo_db.execute(
        "select count(*), quantile_cont(tat_minutes, .5), quantile_cont(tat_minutes, .9) "
        "from main_core.fct_turnaround_times "
        "where is_tat_eligible and tat_definition_code = 'ED_ARRIVAL_TO_DEPARTURE'"
    ).fetchall()[0]
    assert n == 222 and med == pytest.approx(350.5) and p90 == pytest.approx(943.2)


def test_demo_ed_attribution_matches_phase1(demo_db):
    got = dict(
        demo_db.execute(
            "select ed_attribution_status, count(*) "
            "from main_intermediate.int_lab_specimens__ed_attributed group by 1"
        ).fetchall()
    )
    assert got == {"attributed": 1317, "no_matching_ed_stay": 9805}
