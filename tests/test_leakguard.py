from __future__ import annotations

import pytest

from h_analyze import leakguard


@pytest.mark.parametrize(
    "path",
    [
        "data/raw/mimic-iv-demo/2.2/hosp/labevents.csv.gz",
        "data/external/benchmark.csv",
        "warehouse/h_analyze_demo.duckdb",
        "notebooks/scratch.duckdb",
        "exports/fct.parquet",
        "analysis/labevents.csv",
        "edstays.csv",
        ".env",
        "config/.env.local",
        "data/credentialed/mimic-iv-ed/2.2/ed/edstays.csv.gz",
        "somewhere/mimiciv/3.1/hosp/admissions.csv",
        ".netrc",
    ],
)
def test_prohibited_paths_are_blocked(path):
    assert leakguard.check_path(path), path


@pytest.mark.parametrize(
    "path",
    [
        "analytics/dbt/seeds/seed_tat_definitions.csv",
        "data/fixtures/synthetic/mimic_iv_demo/labevents.csv",
        "data/raw/README.md",
        "warehouse/.gitkeep",
        ".env.example",
        "docs/data-policy.md",
        "src/h_analyze/acquire.py",
    ],
)
def test_allowed_paths_pass(path):
    assert leakguard.check_path(path) == [], path


def test_fixture_with_real_looking_ids_is_blocked(tmp_path):
    f = tmp_path / "edstays.csv"
    f.write_text("subject_id,stay_id\n101,1001\n10000032,30000001\n", encoding="utf-8")
    problems = leakguard.check_fixture_content(f, "data/fixtures/synthetic/x/edstays.csv")
    assert len(problems) == 2 and "line 3" in str(problems[0])


def test_repository_passes_leak_guard():
    assert leakguard.scan() == []
