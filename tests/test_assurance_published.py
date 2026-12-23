"""Cross-engine assurance: the published governed engine equals the reference implementation.

Every TAT definition x applicable dimension x statistic (median, P10, P25, P75, P90, mean,
total, population, eligible, excluded, exclusion rate, within-target share, median target
status) and every pathway stage (mean, total, share, complete paths) is recomputed from the
eligible observations by tests/reference_analytics and compared within the contract tolerance.
"""

from __future__ import annotations

import pytest
from reference_analytics.published import verify_warehouse
from reference_analytics.record import write_summary

from h_analyze.paths import warehouse_path


def _check(summary: dict) -> None:
    assert summary["requests"] > 20
    assert summary["comparisons"] > 1000
    assert summary["failures"] == 0, "\n".join(summary["failure_details"])
    assert summary["max_abs_difference"]["count"] == 0
    assert all(x <= 1e-6 for x in summary["max_abs_difference"].values())


def test_published_engine_equals_reference_on_fixture_warehouse(fixture_build):
    summary = verify_warehouse(fixture_build["db"])
    _check(summary)
    write_summary("published_fixtures", {"warehouse": "fixtures", **summary})


@pytest.mark.demo
def test_published_engine_equals_reference_on_demo_warehouse():
    db = warehouse_path("demo")
    if not db.exists():
        pytest.skip("demo warehouse not built (run `h-analyze build`)")
    summary = verify_warehouse(db)
    _check(summary)
    write_summary("published_demo", {"warehouse": "demo", **summary})
