"""Permanent rule: median and P90 are calculated from detail rows at query time.

These checks need no warehouse. They scan the dbt project so that no model, macro or
seed can compute or store a percentile; the dbt test assert_no_precomputed_percentiles
additionally checks the built relations' column names.
"""

from __future__ import annotations

import re

import pytest

from h_analyze.paths import DBT_PROJECT_DIR

PERCENTILE_CALL = re.compile(
    r"\b(quantile|quantile_cont|quantile_disc|median|percentile_cont|percentile_disc|"
    r"approx_quantile|reservoir_quantile|mode)\s*\(",
    re.IGNORECASE,
)
PERCENTILE_NAME = re.compile(
    r"\b\w*(median|percentile|quantile|_p50|_p90|_p95|p90_|p50_)\w*\b", re.IGNORECASE)


def _strip_sql_comments(sql: str) -> str:
    sql = re.sub(r"\{#.*?#\}", "", sql, flags=re.DOTALL)
    sql = re.sub(r"/\*.*?\*/", "", sql, flags=re.DOTALL)
    return re.sub(r"--[^\n]*", "", sql)


def _sql_files() -> list:
    files = sorted((DBT_PROJECT_DIR / "models").rglob("*.sql"))
    files += sorted((DBT_PROJECT_DIR / "macros").rglob("*.sql"))
    assert files, "no dbt SQL found"
    return files


@pytest.mark.parametrize("path", _sql_files(), ids=lambda p: p.name)
def test_no_percentile_function_in_models_or_macros(path):
    code = _strip_sql_comments(path.read_text(encoding="utf-8"))
    assert not PERCENTILE_CALL.search(code), f"{path.name} computes a percentile"


@pytest.mark.parametrize("path", _sql_files(), ids=lambda p: p.name)
def test_no_percentile_named_output_in_models_or_macros(path):
    code = _strip_sql_comments(path.read_text(encoding="utf-8"))
    assert not PERCENTILE_NAME.search(code), f"{path.name} names a percentile column"


def test_seeds_store_no_percentiles():
    for csv in (DBT_PROJECT_DIR / "seeds").glob("*.csv"):
        header = csv.read_text(encoding="utf-8").splitlines()[0]
        assert not PERCENTILE_NAME.search(header), f"{csv.name} has a percentile column"


def test_guard_catches_a_planted_violation():
    planted = "select quantile_cont(tat_minutes, 0.5) as median_tat from t -- comment median"
    assert PERCENTILE_CALL.search(_strip_sql_comments(planted))
    assert not PERCENTILE_CALL.search(_strip_sql_comments("-- median( only in a comment"))
