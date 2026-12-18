"""Repository data-leak guard (an additional safeguard, not a guarantee).

Fails if files that would be committed look like healthcare source data, databases,
credentials or environment files. It checks paths and a few content rules; it cannot
prove that no sensitive data exists in the repository. See docs/data-policy.md.
"""

from __future__ import annotations

import csv
import subprocess
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

from h_analyze.paths import REPO_ROOT

MAX_FILE_BYTES = 1_000_000

# Only these folders may hold delimited data files, and only synthetic/configuration data.
ALLOWED_TABULAR_DIRS = ("analytics/dbt/seeds/", "data/fixtures/synthetic/")
TABULAR_SUFFIXES = {".csv", ".tsv", ".txt.gz", ".psv"}

# Data containers and compressed payloads are never committed anywhere.
FORBIDDEN_SUFFIXES = {
    ".duckdb", ".wal", ".db", ".sqlite", ".sqlite3", ".parquet", ".feather", ".arrow",
    ".gz", ".zip", ".7z", ".tar", ".bz2", ".xz", ".pkl", ".pickle", ".h5", ".hdf5",
    ".npy", ".npz", ".sas7bdat", ".dta", ".sav", ".xlsx", ".xls", ".dat", ".hea", ".edf",
}

# Folders that must only ever contain their README / .gitkeep.
# generated/ and web/public/data/ hold public dashboard snapshots (h-analyze export-dashboard):
# generated at build time, never committed (ADR-007, ADR-009).
GUARDED_DIRS = ("data/raw/", "data/external/", "data/credentialed/", "warehouse/", "generated/",
                "web/public/data/")
GUARDED_DIR_ALLOWED_NAMES = {"README.md", ".gitkeep"}

# MIMIC table names: a file named like one of these outside the synthetic fixture folder
# is treated as possible source data.
MIMIC_TABLE_NAMES = {
    "edstays", "triage", "vitalsign", "pyxis", "diagnosis", "medrecon", "patients",
    "admissions", "transfers", "labevents", "d_labitems", "microbiologyevents", "poe",
    "poe_detail", "emar", "emar_detail", "prescriptions", "pharmacy", "diagnoses_icd",
    "procedures_icd", "drgcodes", "hcpcsevents", "services", "omr", "provider",
    "chartevents", "icustays", "inputevents", "outputevents", "procedureevents",
    "datetimeevents", "ingredientevents", "d_items", "caregiver", "demo_subject_id",
}

SECRET_NAMES = {".netrc", "_netrc", ".pgpass", "credentials.json", "secrets.yml",
                "secrets.yaml", "profiles.local.yml"}

# Real MIMIC identifiers are 8-digit numbers (subject_id 1xxxxxxx, hadm_id 2xxxxxxx,
# stay_id 3xxxxxxx). Synthetic fixtures must stay far below that range.
FIXTURE_ID_COLUMNS = {"subject_id", "hadm_id", "stay_id"}
FIXTURE_ID_CEILING = 1_000_000


@dataclass(frozen=True)
class Violation:
    path: str
    rule: str

    def __str__(self) -> str:
        return f"{self.path}: {self.rule}"


def candidate_files(root: Path = REPO_ROOT) -> list[str]:
    """Tracked files plus untracked files that are not ignored (i.e. could be committed)."""
    out = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        cwd=root, capture_output=True, check=True,
    ).stdout.decode("utf-8")
    return sorted({p for p in out.split("\0") if p})


def _suffixes(name: str) -> set[str]:
    p = PurePosixPath(name.lower())
    found = set(p.suffixes)
    if len(p.suffixes) >= 2:
        found.add("".join(p.suffixes[-2:]))
    return found


def check_path(rel: str) -> list[Violation]:
    v: list[Violation] = []
    lower = rel.lower()
    name = PurePosixPath(rel).name
    stem = name.split(".", 1)[0].lower()
    suffixes = _suffixes(name)
    in_allowed_tabular = lower.startswith(ALLOWED_TABULAR_DIRS)

    for guarded in GUARDED_DIRS:
        if lower.startswith(guarded) and name not in GUARDED_DIR_ALLOWED_NAMES:
            v.append(Violation(rel, f"files under {guarded} are local-only and must not be committed"))
    if suffixes & FORBIDDEN_SUFFIXES:
        v.append(Violation(rel, "database/compressed/binary data file type is never committed"))
    if suffixes & TABULAR_SUFFIXES and not in_allowed_tabular:
        v.append(Violation(rel, f"delimited data files are only allowed under {ALLOWED_TABULAR_DIRS}"))
    if stem in MIMIC_TABLE_NAMES and not lower.startswith("data/fixtures/synthetic/") and (
        suffixes & (TABULAR_SUFFIXES | FORBIDDEN_SUFFIXES | {".json", ".jsonl"})
    ):
        v.append(Violation(rel, "file is named like a MIMIC source table"))
    if name.lower() == ".env" or (name.lower().startswith(".env.") and name != ".env.example"):
        v.append(Violation(rel, "environment files are never committed"))
    if name.lower() in SECRET_NAMES or "physionet" in lower and ("token" in lower or "cred" in lower):
        v.append(Violation(rel, "credential/secret file name"))
    if "mimic-iv-ed/" in lower or "mimiciv/" in lower or "credentialed" in lower.split("/")[0:2]:
        v.append(Violation(rel, "path looks like a credentialed MIMIC directory"))
    return v


def check_fixture_content(path: Path, rel: str) -> list[Violation]:
    """Synthetic fixtures must use identifiers far below real MIMIC identifier ranges."""
    v: list[Violation] = []
    with path.open(newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        id_cols = [c for c in (reader.fieldnames or []) if c in FIXTURE_ID_COLUMNS]
        for line_no, row in enumerate(reader, start=2):
            for col in id_cols:
                value = (row.get(col) or "").strip()
                if value and (not value.isdigit() or int(value) >= FIXTURE_ID_CEILING):
                    v.append(Violation(rel, f"line {line_no}: {col}={value!r} is not a "
                                            f"synthetic id (< {FIXTURE_ID_CEILING:,})"))
    return v


def scan(root: Path = REPO_ROOT, files: list[str] | None = None) -> list[Violation]:
    files = candidate_files(root) if files is None else files
    violations: list[Violation] = []
    for rel in files:
        rel = rel.replace("\\", "/")
        violations.extend(check_path(rel))
        path = root / rel
        if path.is_file():
            if path.stat().st_size > MAX_FILE_BYTES:
                violations.append(Violation(rel, f"file larger than {MAX_FILE_BYTES:,} bytes"))
            if rel.lower().startswith("data/fixtures/synthetic/") and rel.lower().endswith(".csv"):
                violations.extend(check_fixture_content(path, rel))
    return violations


def main() -> int:
    violations = scan()
    for v in violations:
        print(f"BLOCKED {v}")
    if violations:
        print(f"\n{len(violations)} problem(s) found by the data-leak guard.")
        return 1
    print("Leak guard passed: no prohibited data, database, credential or env files found.")
    print("(Additional safeguard only; it does not guarantee that no sensitive data exists.)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
