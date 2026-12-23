"""Repository paths. Every other module resolves locations through here."""

from __future__ import annotations

import os
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

DATA_DIR = REPO_ROOT / "data"
MANIFEST_PATH = DATA_DIR / "source_manifest.yml"
FIXTURES_DIR = DATA_DIR / "fixtures" / "synthetic"
DBT_PROJECT_DIR = REPO_ROOT / "analytics" / "dbt"
METRICS_DIR = REPO_ROOT / "analytics" / "metrics"
ASK_DIR = REPO_ROOT / "analytics" / "ask"
DOCS_DIR = REPO_ROOT / "docs"
# Generated public snapshots (gitignored, guarded by the leak guard). Never committed.
GENERATED_DIR = REPO_ROOT / "generated"


def raw_dir() -> Path:
    """Where open demo downloads live (gitignored). Override with H_ANALYZE_RAW_DIR."""
    override = os.environ.get("H_ANALYZE_RAW_DIR")
    return Path(override).resolve() if override else DATA_DIR / "raw"


def warehouse_path(target: str) -> Path:
    """DuckDB file for a build target (gitignored). Override with H_ANALYZE_WAREHOUSE_DIR."""
    override = os.environ.get("H_ANALYZE_WAREHOUSE_DIR")
    base = Path(override).resolve() if override else REPO_ROOT / "warehouse"
    return base / f"h_analyze_{target}.duckdb"
