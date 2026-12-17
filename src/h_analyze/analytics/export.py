"""Public dashboard snapshot: precomputed, governed, small-cell-safe aggregates (ADR-007).

`h-analyze export-dashboard` writes a static, credential-free JSON snapshot that a future
static dashboard can serve with no database and no server:

    <out>/manifest.json         tier, pipeline run, disclosure policy, file checksums
    <out>/registry.json         public metric, dimension, target and design-token metadata
    <out>/products/<key>.json   one file per dashboard page, every visual's governed result

Every request runs with audience=public, so the small-cell policy is applied to every
patient-derived cell. The output contains aggregates only; a final guard scans it for
row-level identifier fields and refuses to finish if any appear. Tiers that may not be
exported publicly (credentialed_full) are refused. The default output directory,
generated/, is gitignored and guarded by the leak guard: snapshots are not committed.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
from pathlib import Path
from typing import Any

from h_analyze.analytics.engine import AnalyticsEngine
from h_analyze.analytics.errors import AnalyticsError
from h_analyze.analytics.products import run_product

SNAPSHOT_FORMAT = "h-analyze-dashboard-snapshot"
SNAPSHOT_VERSION = 1
# Row-level identifiers that must never appear in a public snapshot.
FORBIDDEN_KEYS = {"subject_id", "hadm_id", "stay_id", "ed_stay_id", "specimen_id", "labevent_id",
                  "workflow_id", "tat_key", "stage_duration_key", "transfer_id"}
FORBIDDEN_KEY_SUFFIXES = ("_ts_shifted", "_ts")


def _forbidden_keys(obj: Any, path: str = "$") -> list[str]:
    hits: list[str] = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in FORBIDDEN_KEYS or str(k).endswith(FORBIDDEN_KEY_SUFFIXES):
                hits.append(f"{path}.{k}")
            hits += _forbidden_keys(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            hits += _forbidden_keys(v, f"{path}[{i}]")
    return hits


def _write(path: Path, data: Any) -> dict[str, Any]:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, indent=1, ensure_ascii=False, sort_keys=False) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")
    raw = text.encode("utf-8")
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def _prepare(out_dir: Path) -> None:
    """Empty a previous snapshot in place (files only: synced folders can lock directories)."""
    if out_dir.exists() and any(out_dir.iterdir()):
        marker = out_dir / "manifest.json"
        if not (marker.exists() and SNAPSHOT_FORMAT in marker.read_text(encoding="utf-8")):
            raise FileExistsError(
                f"{out_dir} is not empty and is not a previous snapshot; refusing to overwrite.")
        for f in sorted(out_dir.rglob("*"), reverse=True):
            if f.is_file():
                f.unlink()
    out_dir.mkdir(parents=True, exist_ok=True)


def registry_document(engine: AnalyticsEngine) -> dict[str, Any]:
    """Public metadata a static dashboard needs to label and explain every number."""
    reg = engine.registry
    src_dims = {}
    for d in reg.dimensions.values():
        src_dims[d.key] = {
            "label": d.label, "description": d.description, "ordinal": d.ordinal,
            "sources": sorted(d.columns), "workflow_types": list(d.workflow_types),
            "filterable": d.filterable, "limitations": list(d.limitations),
            "values": [{"value": v, "label": label} for v, label in d.values] or None,
        }
    labels = reg.policy["targets"]["target_type_labels"]
    return {
        "metrics": {m.key: {**engine.metric_metadata(m), "limitations": list(m.limitations)}
                    for m in reg.metrics.values() if m.public_demo_allowed},
        "dimensions": src_dims,
        "targets": [t.to_dict(labels) for t in engine.targets()],
        "target_status_labels": reg.policy["targets"]["status_labels"],
        "data_tiers": {k: {"label": v["label"], "scope_note": " ".join(str(v.get("scope_note", "")).split())}
                       for k, v in reg.policy["data_tiers"].items()},
        "disclosure": {"public_min_cell_size": engine.min_cell,
                       "suppressed_display": engine.suppressed_display},
        "calendar_rule": engine.calendar_message,
        "visual_rules": reg.visual_rules,
        "design_tokens": reg.design_tokens,
        "interpretation": reg.interpretation,
    }


def export_dashboard(db_path: Path, out_dir: Path) -> dict[str, Any]:
    out_dir = Path(out_dir)
    with AnalyticsEngine(db_path) as engine:
        tier = engine.data_tier()
        if not tier["public_export_allowed"]:
            raise AnalyticsError("not_public", f"Tier {tier['code']} is never exported publicly.")
        documents: dict[str, Any] = {"registry.json": registry_document(engine)}
        for p in engine.registry.products:
            documents[f"products/{p['key']}.json"] = run_product(engine, p["key"], audience="public")

        # Everything is computed and checked before anything is written.
        hits = [h for name, doc in documents.items() for h in _forbidden_keys(doc, name)]
        if hits:
            raise AnalyticsError("not_public", "Snapshot contains row-level fields; nothing written.",
                                 {"fields": hits[:20]})
        _prepare(out_dir)
        files = {name: _write(out_dir / name, doc) for name, doc in documents.items()}
        manifest = {
            "format": SNAPSHOT_FORMAT,
            "format_version": SNAPSHOT_VERSION,
            "generated_at": dt.datetime.now(dt.UTC).replace(microsecond=0).isoformat(),
            "data_tier": {k: tier[k] for k in ("code", "label", "scope_note")},
            "generated_from": engine.generated_from(),
            "audience": "public",
            "contains_row_level_data": False,
            "disclosure": {
                "public_min_cell_size": engine.min_cell,
                "rule": (f"Patient-derived cells with 1-{engine.min_cell - 1} records are withheld "
                         f"and shown as '{engine.suppressed_display}'. Zero is shown."),
                "policy": "H-Analyze project policy (docs/data-policy.md), not a data-use-agreement clause.",
            },
            "products": [p["key"] for p in engine.registry.products],
            "files": files,
            "notice": ("Generated artefact. Not committed to the repository. Illustrative sample results; "
                       "not hospital-wide performance and not clinical advice."),
        }
        _write(out_dir / "manifest.json", manifest)
        return manifest
