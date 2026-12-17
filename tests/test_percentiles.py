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
        ([60, 150, 240, 240, 360, 360, 600, 660], 300.0, 618.0),  # = fixture ED LOS
        ([0, 30, 40, 45, 75, 90, 120, 11520], 60.0, 3540.0),  # = fixture lab first result
    ],
)
def test_quantile_cont_matches_hand_computation(values, median, p90):
    got_median, got_p90 = _quantiles(values)
    assert got_median == pytest.approx(median)
    assert got_p90 == pytest.approx(p90)


def test_median_of_group_medians_is_not_the_overall_median():
    """Why percentiles are never pre-aggregated for roll-up."""
    stat, routine = [0, 30, 40, 45, 120], [75, 90, 11520]  # = fixture lab first result
    overall, _ = _quantiles(stat + routine)
    m_stat, _ = _quantiles(stat)
    m_routine, _ = _quantiles(routine)
    median_of_medians, _ = _quantiles([m_stat, m_routine])
    assert (m_stat, m_routine, overall) == (40.0, 90.0, 60.0)
    assert median_of_medians == pytest.approx(65.0)
    assert median_of_medians != overall


def test_stage_medians_do_not_add_up_but_means_do():
    """Why bottleneck decomposition uses means/sums of stages, never medians."""
    stage_a, stage_b = [10, 20, 90], [90, 20, 10]  # three complete paths, stage by stage
    totals = [a + b for a, b in zip(stage_a, stage_b, strict=True)]  # [100, 40, 100]
    med_a, _ = _quantiles(stage_a)
    med_b, _ = _quantiles(stage_b)
    med_total, _ = _quantiles(totals)
    assert med_a + med_b == 40.0 and med_total == 100.0
    assert med_a + med_b != med_total
    mean = lambda xs: sum(xs) / len(xs)  # noqa: E731
    assert mean(stage_a) + mean(stage_b) == pytest.approx(mean(totals))
