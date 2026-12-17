"""Median / P90 validation against hand-computed values (Blueprint §7).

H-Analyze computes percentiles with DuckDB quantile_cont (linear interpolation between
order statistics: position = p * (n - 1)) from ELIGIBLE DETAIL ROWS at the requested
grain. These tests pin that behaviour and show why stored medians must not be rolled up.
"""

from __future__ import annotations

import duckdb
import pytest


def _quantiles(values: list[float]) -> tuple[float, float]:
    con = duckdb.connect()
    con.execute("create table t (v double)")
    con.executemany("insert into t values (?)", [[v] for v in values])
    row = con.execute("select quantile_cont(v, 0.5), quantile_cont(v, 0.9) from t").fetchall()[0]
    con.close()
    return row[0], row[1]


@pytest.mark.parametrize(
    ("values", "median", "p90"),
    [
        ([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 55.0, 91.0),  # p90 pos 8.1 -> 90 + .1*10
        ([5], 5.0, 5.0),
        ([1, 2], 1.5, 1.9),
        ([7, 1, 3], 3.0, 6.2),  # unsorted input; p90 pos 1.8 -> 3 + .8*4
        ([60, 150, 240, 360, 360, 600], 300.0, 480.0),  # = fixture ED LOS
        ([0, 30, 45, 75, 90, 120, 11520], 75.0, 4680.0),  # = fixture lab first result
    ],
)
def test_quantile_cont_matches_hand_computation(values, median, p90):
    got_median, got_p90 = _quantiles(values)
    assert got_median == pytest.approx(median)
    assert got_p90 == pytest.approx(p90)


def test_median_of_group_medians_is_not_the_overall_median():
    """Why percentiles are never pre-aggregated for roll-up."""
    stat, routine = [0, 30, 45, 120], [75, 90, 11520]
    overall, _ = _quantiles(stat + routine)
    m_stat, _ = _quantiles(stat)
    m_routine, _ = _quantiles(routine)
    median_of_medians, _ = _quantiles([m_stat, m_routine])
    assert (m_stat, m_routine, overall) == (37.5, 90.0, 75.0)
    assert median_of_medians == pytest.approx(63.75)
    assert median_of_medians != overall
