"""Public dashboard snapshot: precomputed, governed, disclosure-audited aggregates (ADR-007, ADR-008).

`h-analyze export-dashboard` writes a static, credential-free JSON snapshot that the static
dashboard (web/) serves with no database and no server:

    <out>/manifest.json                   tier, pipeline run, disclosure audit, file checksums
    <out>/registry.json                   public metric, dimension, target, design-token metadata
    <out>/products/<page>.json            one file per page: every visual's governed result,
                                          the page filters and, per visual and filter, whether
                                          the visual is sliced, highlights the value, or is not
                                          applicable (with the engine's reason)
    <out>/products/<page>/<filter>/<i>.json   one slice per filter value (loaded on demand)
    <out>/ask/registry.json               Ask H-Analyze intent registry (analytics/ask, ADR-010)
    <out>/ask/evidence/<page>/<visual>.json   evidence objects of the protected results that the
                                          registered intents read (base and page-filter slices)

Interactivity comes from these pre-generated slices: one filter value at a time, every
applicable visual re-run by the engine with that filter. No row-level data is shipped.

Every request runs with audience=public. The base pages and every slice are disclosure-
protected as ONE unit (analytics/disclosure.py): a withheld cell cannot be derived from any
combination of published numbers across pages and slices. Ask H-Analyze evidence is taken
from those same protected results after protection, so it adds no number. A final scan
(analytics/safety.py) checks the documents before anything is written. Tiers that may not
be exported publicly (credentialed_full) are refused. The output is gitignored.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
from pathlib import Path
from typing import Any

from h_analyze.analytics.ask import AskEvidence, validated_ask
from h_analyze.analytics.disclosure import protect
from h_analyze.analytics.engine import (
    INTERPRETATION_ALLOWED,
    INTERPRETATION_NOT_ALLOWED,
    AnalyticsEngine,
    QueryRun,
    to_json_value,
)
from h_analyze.analytics.errors import AnalyticsError
from h_analyze.analytics.products import assemble_visual, visual_requests, visual_runs
from h_analyze.analytics.safety import FORBIDDEN_KEYS, scan_documents

SNAPSHOT_FORMAT = "h-analyze-dashboard-snapshot"
SNAPSHOT_VERSION = 2

__all__ = ["FORBIDDEN_KEYS", "SNAPSHOT_FORMAT", "build_documents", "export_dashboard", "registry_document"]

# Result keys kept in a slice; the rest (metadata, limitations) is in the base page.
SLICE_RESULT_KEYS = ("query_id", "request", "filters_applied", "rows", "totals", "sample_size", "truncated")
# Complementary suppression withholds cells of low-priority runs first (analytics/disclosure.py):
# filter slices pay first, then the interior cells of two-dimensional views, then one-dimensional
# breakdowns; headline KPI cards last. Margins are kept wherever the audit allows.
PRIORITY_KPI, PRIORITY_ONE_DIM, PRIORITY_TWO_DIM, PRIORITY_SLICE = 1000, 100, 10, 1


def base_priority(visual: dict[str, Any]) -> int:
    if visual["visual"] == "kpi":
        return PRIORITY_KPI
    n_dims = len(visual["request"].get("dimensions") or [])
    return PRIORITY_TWO_DIM if n_dims >= 2 else PRIORITY_ONE_DIM
# Result keys identical in every result: published once, in registry.json and manifest.json.
SHARED_RESULT_KEYS = ("interpretation", "generated_from", "data_tier")


def _write(path: Path, data: Any) -> dict[str, Any]:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, separators=(",", ":"), ensure_ascii=False) + "\n"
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
    dims = {}
    for d in reg.dimensions.values():
        dims[d.key] = {
            "label": d.label, "description": d.description, "ordinal": d.ordinal,
            "sources": sorted(d.columns), "workflow_types": list(d.workflow_types),
            "filterable": d.filterable, "limitations": list(d.limitations),
            "values": [{"value": v, "label": label} for v, label in d.values] or None,
        }
    labels = reg.policy["targets"]["target_type_labels"]
    disclosure = reg.policy["disclosure"]
    return {
        "metrics": {m.key: {**engine.metric_metadata(m), "limitations": list(m.limitations)}
                    for m in reg.metrics.values() if m.public_demo_allowed},
        "counts": {"metrics": len(reg.metrics), "dimensions": len(reg.dimensions),
                   "products": len(reg.products),
                   "visuals": sum(len(p["visuals"]) for p in reg.products)},
        "dimensions": dims,
        "parameters": {
            lookup: {k: {f: to_json_value(v) for f, v in row.items()}
                     for k, row in engine.parameter_values(lookup).items()}
            for lookup in ("tat_definitions", "pathways")
        },
        "targets": [t.to_dict(labels) for t in engine.targets()],
        "target_status_labels": reg.policy["targets"]["status_labels"],
        "data_tiers": {k: {"label": v["label"], "scope_note": " ".join(str(v.get("scope_note", "")).split())}
                       for k, v in reg.policy["data_tiers"].items()},
        "disclosure": {"public_min_cell_size": engine.min_cell,
                       "suppressed_display": engine.suppressed_display,
                       "suppressed_status": engine.suppressed_status,
                       "accounting_metrics": sorted(engine.accounting_metrics),
                       "accounting_dimensions": sorted(engine.accounting_dimensions),
                       "notes": [" ".join(t.split()) for t in disclosure.get("limitations", [])]},
        "calendar_rule": engine.calendar_message,
        "visual_rules": reg.visual_rules,
        "design_tokens": reg.design_tokens,
        "interpretation": {"metric_types": reg.interpretation, "allowed": INTERPRETATION_ALLOWED,
                           "not_allowed": INTERPRETATION_NOT_ALLOWED},
    }


def _results(visual_doc: dict[str, Any]) -> list[dict[str, Any]]:
    if "result" in visual_doc:
        return [visual_doc["result"]]
    return [s["result"] for s in visual_doc.get("series", [])]


def _slim(doc: dict[str, Any]) -> dict[str, Any]:
    for v in doc["visuals"]:
        for r in _results(v):
            for k in SHARED_RESULT_KEYS:
                r.pop(k, None)
    return doc


def _compact(visual_doc: dict[str, Any]) -> dict[str, Any]:
    def one(r: dict[str, Any]) -> dict[str, Any]:
        return {k: r[k] for k in SLICE_RESULT_KEYS if k in r}

    if "result" in visual_doc:
        return {"result": one(visual_doc["result"])}
    return {"series": [{"value": s["value"], "result": one(s["result"])} for s in visual_doc["series"]]}


def slice_mode(engine: AnalyticsEngine, visual: dict[str, Any], dim_key: str,
               product: dict[str, Any] | None = None) -> tuple[str, str | None]:
    """How a visual responds to a page filter: sliced | highlight | fixed | not_sliced | not_applicable."""
    dims = list(visual["request"].get("dimensions") or [])
    if dim_key in dims:
        return "highlight", None
    if visual.get("slice") is False:
        note = visual.get("slice_note") or (product or {}).get("unsliced_note") or "Not filtered."
        return "fixed", " ".join(str(note).split())
    n_dims = len(dims) + (1 if visual.get("vary") and visual["visual"] != "kpi" else 0)
    if n_dims >= 2:
        return "not_sliced", "Two-dimensional view: it already shows every group, so it is not filtered."
    dim = engine.registry.dimensions[dim_key]
    for _n, _v, req in visual_requests(visual, "public"):
        try:
            vr = engine.validate(req)
            allowed = engine.allowed_values(dim, vr.source) if vr.source.key in dim.columns else {}
            value = next(iter(allowed), None)
            engine.validate({**req, "filters": {**(req.get("filters") or {}), dim_key: [value]}})
        except AnalyticsError as exc:
            return "not_applicable", exc.message
    return "sliced", None


def _filter_values(engine: AnalyticsEngine, dim_key: str,
                   visuals: list[dict[str, Any]]) -> list[tuple[Any, str]]:
    """Allowed values of a page filter across the sources of its sliced visuals, in registry order."""
    dim = engine.registry.dimensions[dim_key]
    values: dict[str, tuple[Any, str]] = {}
    for v in visuals:
        for _n, _v, req in visual_requests(v, "public"):
            vr = engine.validate(req)
            for k, hit in engine.allowed_values(dim, vr.source).items():
                values.setdefault(k, hit)
    return list(values.values())


def pipeline_summary(engine: AnalyticsEngine) -> dict[str, Any]:
    """Model and test counts of the build that produced the snapshot (mart_pipeline_status)."""
    rows = engine._fetch(
        "select resource_type, count(*) as n, sum(n_tests_passed) as passed, sum(n_tests_warned) as warned, "
        "sum(n_tests_failed) as failed, sum(n_tests_skipped) as skipped "
        "from main_ops.mart_pipeline_status group by 1 order by 1")
    by_type = {r["resource_type"]: int(r["n"]) for r in rows}
    return {
        "relations_by_type": by_type,
        "tests_passed": int(sum(r["passed"] or 0 for r in rows)),
        "tests_warned": int(sum(r["warned"] or 0 for r in rows)),
        "tests_failed": int(sum(r["failed"] or 0 for r in rows)),
        "tests_skipped": int(sum(r["skipped"] or 0 for r in rows)),
    }


def build_documents(engine: AnalyticsEngine) -> tuple[dict[str, Any], dict[str, Any]]:
    """Compute every public document (base pages and slices) and protect them as one unit."""
    reg = engine.registry
    tier = engine.data_tier()
    if not tier["public_export_allowed"]:
        raise AnalyticsError("not_public", f"Tier {tier['code']} is never exported publicly.")

    all_runs: list[QueryRun] = []
    pages = []
    for product in reg.products:
        base = [(v, visual_runs(engine, v, "public")) for v in product["visuals"]]
        for v, runs in base:
            for _n, _val, r in runs:
                r.priority = base_priority(v)
                all_runs.append(r)
        filters = []
        for dim_key in product.get("filters") or []:
            modes = {v["key"]: slice_mode(engine, v, dim_key, product) for v in product["visuals"]}
            sliced = [v for v in product["visuals"] if modes[v["key"]][0] == "sliced"]
            values = []
            for i, (typed, label) in enumerate(_filter_values(engine, dim_key, sliced)):
                runs = [(v, visual_runs(engine, v, "public", {dim_key: [typed]})) for v in sliced]
                all_runs += [r for _v, rs in runs for _n, _val, r in rs]
                values.append({"index": i, "value": typed, "label": label, "runs": runs})
            filters.append({"dimension": dim_key, "modes": modes, "values": values})
        pages.append({"product": product, "base": base, "filters": filters})

    report = protect(engine, all_runs)

    # Ask H-Analyze evidence is taken from these same protected results (ADR-010).
    ask = AskEvidence(validated_ask(reg))
    slice_modes: dict[tuple[str, str, str], str] = {}
    published_values: set[tuple[str, str]] = set()

    docs: dict[str, Any] = {}
    for page in pages:
        product = page["product"]
        key = product["key"]
        visuals = [assemble_visual(engine, v, runs) for v, runs in page["base"]]
        for v in visuals:
            for res in _results(v):
                for row in res["rows"]:
                    published_values.update((d, str(dv["value"])) for d, dv in row["dimensions"].items())
            if ask.wants(key, v["key"]):
                ask.add(key, v)
        page_filters = []
        for f in page["filters"]:
            dim = reg.dimensions[f["dimension"]]
            for v in visuals:
                mode, reason = f["modes"][v["key"]]
                v.setdefault("filter_modes", {})[f["dimension"]] = {"mode": mode, "reason": reason}
                slice_modes[(key, v["key"], f["dimension"])] = mode
            vals = []
            for val in f["values"]:
                path = f"products/{key}/{f['dimension']}/{val['index']}.json"
                flt = {"dimension": f["dimension"], "value": to_json_value(val["value"]),
                       "label": val["label"]}
                published_values.add((f["dimension"], str(flt["value"])))
                assembled = [(v, assemble_visual(engine, v, runs)) for v, runs in val["runs"]]
                for v, doc in assembled:
                    if ask.wants(key, v["key"], f["dimension"]):
                        ask.add(key, doc, flt)
                docs[path] = {
                    "product": key,
                    "filter": flt,
                    "visuals": {v["key"]: _compact(doc) for v, doc in assembled},
                }
                vals.append({"value": to_json_value(val["value"]), "label": val["label"], "slice": path})
            page_filters.append({"dimension": f["dimension"], "label": dim.label,
                                 "description": dim.description, "values": vals})
        docs[f"products/{key}.json"] = _slim({
            "product": key,
            "title": product["title"],
            "purpose": product["purpose"],
            "audience": "public",
            "filters": page_filters,
            "visuals": visuals,
        })
    ask.check(slice_modes, published_values)
    docs.update(ask.documents({p["key"]: list(p.get("filters") or []) for p in reg.products}))
    docs["registry.json"] = registry_document(engine)
    return docs, report.to_dict()


def export_dashboard(db_path: Path, out_dir: Path) -> dict[str, Any]:
    out_dir = Path(out_dir)
    with AnalyticsEngine(db_path) as engine:
        tier = engine.data_tier()
        documents, audit = build_documents(engine)

        # Everything is computed and checked before anything is written.
        problems = scan_documents(documents)
        if problems:
            raise AnalyticsError("not_public", "Public safety scan failed; nothing written.",
                                 {"problems": problems[:20], "n_problems": len(problems)})
        _prepare(out_dir)
        files = {name: _write(out_dir / name, doc) for name, doc in documents.items()}
        manifest = {
            "format": SNAPSHOT_FORMAT,
            "format_version": SNAPSHOT_VERSION,
            "generated_at": dt.datetime.now(dt.UTC).replace(microsecond=0).isoformat(),
            "data_tier": {k: tier[k] for k in ("code", "label", "scope_note")},
            "generated_from": engine.generated_from(),
            "pipeline": pipeline_summary(engine),
            "audience": "public",
            "contains_row_level_data": False,
            "disclosure": {
                "public_min_cell_size": engine.min_cell,
                "rule": (f"Patient-derived cells counting 1-{engine.min_cell - 1} records are withheld, and "
                         "further cells are withheld until no withheld count can be derived from any "
                         f"combination of published numbers. Every withheld cell reads "
                         f"'{engine.suppressed_display}'. Zero is shown."),
                "audit": audit,
                "policy": "H-Analyze project policy (docs/data-policy.md, ADR-008), "
                          "not a data-use-agreement clause.",
            },
            "products": [p["key"] for p in engine.registry.products],
            "files": files,
            "notice": ("Generated artefact. Not committed to the repository. Illustrative sample results; "
                       "not hospital-wide performance and not clinical advice."),
        }
        _write(out_dir / "manifest.json", manifest)
        return manifest
