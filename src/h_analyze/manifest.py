"""Typed access to data/source_manifest.yml (the single source of dataset metadata)."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import yaml

from h_analyze.paths import MANIFEST_PATH

OPEN = "open"
CREDENTIALED = "credentialed"
_ACCESS_CLASSES = {OPEN, CREDENTIALED}


class ManifestError(ValueError):
    """The manifest is malformed or inconsistent."""


@dataclass(frozen=True)
class SourceFile:
    path: str
    sha256: str
    role: str  # "table" or "license"
    table: str | None = None


@dataclass(frozen=True)
class Dataset:
    key: str
    title: str
    version: str
    access: str
    landing_page: str
    doi: str
    license_name: str
    license_url: str
    citation: str
    raw_schema: str
    base_url: str | None = None
    checksum_list: str | None = None
    local_dir: str | None = None
    files: tuple[SourceFile, ...] = field(default_factory=tuple)

    @property
    def is_open(self) -> bool:
        return self.access == OPEN

    @property
    def tables(self) -> tuple[SourceFile, ...]:
        return tuple(f for f in self.files if f.role == "table")


def load_manifest(path: Path = MANIFEST_PATH) -> dict[str, Dataset]:
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    if raw.get("manifest_version") != 1:
        raise ManifestError("Unsupported manifest_version (expected 1).")
    datasets: dict[str, Dataset] = {}
    for key, d in raw["datasets"].items():
        access = d.get("access")
        if access not in _ACCESS_CLASSES:
            raise ManifestError(f"{key}: access must be one of {sorted(_ACCESS_CLASSES)}")
        files = tuple(
            SourceFile(path=f["path"], sha256=f["sha256"].lower(), role=f["role"],
                       table=f.get("table"))
            for f in d.get("files", [])
        )
        if access == CREDENTIALED and files:
            raise ManifestError(
                f"{key}: credentialed datasets must not list downloadable files (ADR-004)."
            )
        if access == OPEN:
            for required in ("base_url", "checksum_list", "local_dir"):
                if not d.get(required):
                    raise ManifestError(f"{key}: open dataset is missing '{required}'.")
            for f in files:
                if len(f.sha256) != 64:
                    raise ManifestError(f"{key}/{f.path}: sha256 must be 64 hex chars.")
                if f.role == "table" and not f.table:
                    raise ManifestError(f"{key}/{f.path}: table files need a 'table' name.")
        datasets[key] = Dataset(
            key=key,
            title=d["title"],
            version=str(d["version"]),
            access=access,
            landing_page=d["landing_page"],
            doi=d["doi"],
            license_name=d["license"]["name"],
            license_url=d["license"]["url"],
            citation=d["citation"],
            raw_schema=d["raw_schema"],
            base_url=d.get("base_url"),
            checksum_list=d.get("checksum_list"),
            local_dir=d.get("local_dir"),
            files=files,
        )
    return datasets


def open_datasets(manifest: dict[str, Dataset] | None = None) -> list[Dataset]:
    manifest = manifest if manifest is not None else load_manifest()
    return [d for d in manifest.values() if d.is_open]
