"""Public-safety scan of a dashboard snapshot and of the built static site (ADR-008).

Independent of the code that produced the snapshot, it re-reads what would be published and
reports any:

- row-level identifier field (subject, admission, stay, specimen, result ids), timestamp
  field or clinical result field;
- raw timestamp text (a calendar date) outside the whitelisted build-time fields;
- withheld cell that carries a number, or a withheld cell whose label or status differs
  from the single public form (primary and complementary must look the same);
- shown patient-derived cell whose count n, count value or rate numerator k is 1-10
  (whole-definition accounting cells, marked disclosure: accounting, are exempt);
- complete 1-D breakdown with exactly one withheld cell next to a shown total
  (the subtraction leak complementary suppression exists to prevent);
- published number equal to a real entity id of the warehouse (when ids are supplied);
- Ask H-Analyze evidence object that does not restate a shown published cell exactly, or an
  unavailable-cell entry that carries a number.

`h-analyze scan-public <dir>` runs it on a snapshot or on web/dist; CI fails on any finding.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from pathlib import Path
from typing import Any

FORBIDDEN_KEYS = {
    # row-level identifiers
    "subject_id", "hadm_id", "stay_id", "ed_stay_id", "specimen_id", "labevent_id", "workflow_id",
    "tat_key", "stage_duration_key", "transfer_id", "pharmacy_id", "poe_id", "order_provider_id",
    # raw event times
    "charttime", "storetime", "intime", "outtime", "admittime", "dischtime", "deathtime", "dod",
    # clinical result values and patient attributes
    "value_num", "valuenum", "valueuom", "ref_range_lower", "ref_range_upper", "comments",
    "anchor_age", "anchor_year", "gender",
}
FORBIDDEN_KEY_SUFFIXES = ("_ts_shifted", "_ts")
TIMESTAMP_KEYS_ALLOWED = {"generated_at", "pipeline_run_completed_at", "built_at"}
DATE_TEXT = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
QUALITY_CELL_METRICS = {
    "population": "tat_population_volume", "eligible": "tat_eligible_volume",
    "excluded": "tat_excluded_volume", "exclusion_rate": "tat_exclusion_rate",
    "flagged_eligible": "tat_flagged_volume",
}
CELL_KEYS = {"value", "n", "status", "display"}


def _walk(obj: Any, path: str = "$") -> Iterable[tuple[str, Any, Any]]:
    """(path, key, value) for every dict entry and list item."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield f"{path}.{k}", k, v
            yield from _walk(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield f"{path}[{i}]", None, v
            yield from _walk(v, f"{path}[{i}]")


def _is_cell(x: Any) -> bool:
    return isinstance(x, dict) and CELL_KEYS <= set(x)


def _structure_problems(name: str, doc: Any) -> list[str]:
    out = []
    for path, key, value in _walk(doc, name):
        if key is not None and (key in FORBIDDEN_KEYS or str(key).endswith(FORBIDDEN_KEY_SUFFIXES)):
            out.append(f"{path}: row-level or clinical field")
        if isinstance(value, str) and DATE_TEXT.search(value) and key not in TIMESTAMP_KEYS_ALLOWED:
            out.append(f"{path}: calendar date text")
        if isinstance(value, str) and value.strip() == "<11":
            out.append(f"{path}: legacy small-cell label (withheld cells must all read the same)")
    return out


class _CellChecker:
    def __init__(self, metrics: dict[str, dict[str, Any]], min_cell: int, suppressed_status: str,
                 suppressed_display: str, accounting_metrics: Iterable[str] = (),
                 accounting_dimensions: Iterable[str] = ()):
        self.metrics = metrics
        self.accounting_metrics = set(accounting_metrics)
        self.accounting_dimensions = set(accounting_dimensions)
        self.min_cell = min_cell
        self.status = suppressed_status
        self.display = suppressed_display
        self.problems: list[str] = []

    def small(self, x: Any) -> bool:
        return isinstance(x, (int, float)) and 0 < x < self.min_cell

    def cell(self, path: str, metric_key: str | None, cell: dict[str, Any],
             whole_definition: bool = True) -> None:
        if cell.get("disclosure") == "accounting" and (
                metric_key not in self.accounting_metrics or not whole_definition):
            self.problems.append(f"{path}: accounting marker outside whole-definition accounting")
        if "k" in cell:
            self.problems.append(f"{path}: cell exposes a numerator field")
        if cell["status"] == self.status:
            extra = [k for k, v in cell.items() if isinstance(v, (int, float)) and not isinstance(v, bool)]
            if cell["value"] is not None or cell["n"] is not None or extra:
                self.problems.append(f"{path}: withheld cell carries a number")
            if cell["display"] != self.display:
                self.problems.append(f"{path}: withheld cell label differs from {self.display!r}")
            return
        meta = self.metrics.get(metric_key or "")
        if meta is None or meta.get("disclosure") != "patient_derived":
            return
        if cell.get("disclosure") == "accounting":
            return
        if self.small(cell.get("n")):
            self.problems.append(f"{path}: shown patient-derived n of {cell['n']} (< {self.min_cell})")
        value = cell.get("value")
        if meta.get("type") == "count" and self.small(value):
            self.problems.append(f"{path}: shown patient-derived count of {value}")
        if meta.get("type") == "rate" and isinstance(value, (int, float)) and isinstance(cell.get("n"), int):
            k = round(value * cell["n"])
            if self.small(k):
                self.problems.append(f"{path}: shown rate reveals a numerator of {k}")

    def result(self, path: str, res: dict[str, Any]) -> None:
        req = res.get("request") or {}
        metric_keys = list(req.get("metrics") or [m["key"] for m in res.get("metrics") or []])
        rows = res.get("rows") or []
        unfiltered = not (res.get("filters_applied") or req.get("filters"))
        whole = unfiltered and set(req.get("dimensions") or []) <= self.accounting_dimensions
        for i, row in enumerate(rows):
            for mk, cell in (row.get("values") or {}).items():
                if _is_cell(cell):
                    self.cell(f"{path}.rows[{i}].{mk}", mk, cell, whole)
        totals = res.get("totals")
        if totals:
            for mk, cell in (totals.get("values") or {}).items():
                if _is_cell(cell):
                    self.cell(f"{path}.totals.{mk}", mk, cell, unfiltered)
        qc = res.get("quality_context") or {}
        for field, mk in QUALITY_CELL_METRICS.items():
            if _is_cell(qc.get(field)):
                self.cell(f"{path}.quality_context.{field}", mk, qc[field])
        for j, reason in enumerate(qc.get("exclusion_reasons") or []):
            if _is_cell(reason):
                self.cell(f"{path}.quality_context.exclusion_reasons[{j}]", "tat_excluded_volume", reason)
        # Subtraction leak: one withheld cell in a complete 1-D breakdown with a shown total.
        if rows and not res.get("truncated") and totals and len(rows[0].get("dimensions") or {}) == 1:
            for mk in metric_keys:
                cells = [r["values"].get(mk) for r in rows if _is_cell(r["values"].get(mk))]
                hidden = [c for c in cells if c["status"] == self.status]
                total = (totals.get("values") or {}).get(mk)
                if len(hidden) == 1 and _is_cell(total) and total["status"] != self.status:
                    self.problems.append(f"{path}.{mk}: one withheld cell beside a shown total")


def _results_in(doc: Any, path: str) -> Iterable[tuple[str, dict[str, Any]]]:
    for p, key, value in _walk(doc, path):
        if key == "result" and isinstance(value, dict) and "rows" in value:
            yield p, value


EVIDENCE_KEYS = {"metric", "value", "sample_size", "source_query_id"}
SHOWN_STATUSES = {"ok", "below_display_min_n"}


def _dims_key(dims: dict[str, Any]) -> tuple:
    return tuple(sorted((k, v["label"] if isinstance(v, dict) else v) for k, v in dims.items()))


def _evidence_problems(documents: dict[str, Any]) -> list[str]:
    """Ask H-Analyze evidence must restate shown published cells exactly, and nothing else.

    Every evidence object must match a SHOWN cell of a published result (same query id,
    grouping, metric, value and n); an entry listing an unavailable cell must carry no number.
    So the evidence files cannot hold a withheld value, an unpublished number or a new figure.
    """
    shown: dict[tuple, tuple[Any, Any]] = {}
    for name, doc in documents.items():
        for _path, res in _results_in(doc, name):
            qid = res.get("query_id")
            rows = [(_dims_key(r.get("dimensions") or {}), r) for r in res.get("rows") or []]
            if res.get("totals"):
                rows.append((("__total__",), res["totals"]))
            for dkey, row in rows:
                for mk, cell in (row.get("values") or {}).items():
                    if _is_cell(cell) and cell["status"] in SHOWN_STATUSES:
                        shown[(qid, dkey, mk)] = (cell["value"], cell["n"])
    problems = []
    for name, doc in documents.items():
        for path, key, value in _walk(doc, name):
            if key == "unavailable" and isinstance(value, list):
                for i, u in enumerate(value):
                    nums = [k for k, x in (u or {}).items()
                            if isinstance(x, (int, float)) and not isinstance(x, bool)]
                    if nums or (u or {}).get("status") in SHOWN_STATUSES:
                        problems.append(
                            f"{path}[{i}]: unavailable-cell entry carries a number or a shown status")
            if not (isinstance(value, dict) and EVIDENCE_KEYS <= set(value)):
                continue
            total = value.get("scope") == "total"
            dkey = ("__total__",) if total else _dims_key(value.get("dimensions") or {})
            hit = shown.get((value["source_query_id"], dkey, value["metric"]))
            if hit is None or hit != (value["value"], value["sample_size"]):
                problems.append(f"{path}: evidence object not backed by a shown published cell")
    return problems


def scan_documents(documents: dict[str, Any], *, id_values: set[int] | None = None) -> list[str]:
    """Scan snapshot documents {relative path: parsed JSON}. Returns problems (empty = safe)."""
    registry = documents.get("registry.json") or {}
    disclosure = registry.get("disclosure") or {}
    checker = _CellChecker(registry.get("metrics") or {}, int(disclosure.get("public_min_cell_size", 11)),
                           disclosure.get("suppressed_status", "suppressed"),
                           disclosure.get("suppressed_display", "Suppressed"),
                           disclosure.get("accounting_metrics", ()),
                           disclosure.get("accounting_dimensions", ()))
    problems: list[str] = []
    for name, doc in documents.items():
        problems += _structure_problems(name, doc)
        for path, res in _results_in(doc, name):
            checker.result(path, res)
        if id_values:
            for path, _key, value in _walk(doc, name):
                if isinstance(value, int) and not isinstance(value, bool) and value in id_values:
                    problems.append(f"{path}: number equals a warehouse entity id")
    return problems + checker.problems + _evidence_problems(documents)


def scan_directory(root: Path, *, id_values: set[int] | None = None) -> tuple[list[str], int]:
    """Scan every file under root (a snapshot or a built site). Returns (problems, files scanned)."""
    root = Path(root)
    documents: dict[str, Any] = {}
    problems: list[str] = []
    n = 0
    key_pattern = re.compile(r"[\"'](" + "|".join(sorted(FORBIDDEN_KEYS)) + r")[\"']\s*:")
    id_pattern = re.compile(r"(?<![\w.])\d{7,9}(?![\w.])")
    for f in sorted(root.rglob("*")):
        if not f.is_file():
            continue
        n += 1
        rel = f.relative_to(root).as_posix()
        if f.suffix == ".json":
            try:
                documents[rel] = json.loads(f.read_text(encoding="utf-8"))
            except json.JSONDecodeError as exc:
                problems.append(f"{rel}: not valid JSON ({exc})")
            continue
        if f.suffix in {".js", ".mjs", ".html", ".css", ".txt", ".map", ".svg", ".webmanifest"}:
            text = f.read_text(encoding="utf-8", errors="replace")
            for m in key_pattern.finditer(text):
                problems.append(f"{rel}: row-level field name {m.group(1)!r} in asset")
            if re.search(r"\b2[12]\d{2}-\d{2}-\d{2}\b", text):  # MIMIC shifted years 2100-2299
                problems.append(f"{rel}: shifted calendar date text in asset")
            if id_values:
                for m in id_pattern.finditer(text):
                    if int(m.group(0)) in id_values:
                        problems.append(f"{rel}: number {m.group(0)} equals a warehouse entity id")
    if documents:
        # A built site keeps the snapshot under data/; scan each snapshot (the folder holding its
        # manifest.json) as one unit with its own registry, Ask evidence included.
        groups: dict[str, dict[str, Any]] = {}
        for rel in documents:
            if rel == "manifest.json" or rel.endswith("/manifest.json"):
                groups[rel[: -len("manifest.json")]] = {}
        if not groups:
            groups[""] = {}
        for rel, doc in documents.items():
            prefix = max((p for p in groups if rel.startswith(p)), key=len, default="")
            groups.setdefault(prefix, {})[rel[len(prefix):]] = doc
        for prefix, docs in groups.items():
            problems += [f"{prefix}{p}" for p in scan_documents(docs, id_values=id_values)]
    return problems, n


# Ids below this are indistinguishable from ordinary counts (result-row ids start at 1); the
# identifier-field scan covers them. Subject, stay and most specimen ids are 8-digit numbers.
ID_NUMBER_FLOOR = 1_000_000


def warehouse_entity_ids(con: Any) -> set[int]:
    """Row-level ids of the warehouse (>= ID_NUMBER_FLOOR), to check none is published as a number."""
    ids: set[int] = set()
    for sql in ("select distinct subject_id from main_core.fct_ed_visits",
                "select distinct stay_id from main_core.fct_ed_visits",
                "select distinct subject_id from main_core.fct_lab_specimens",
                "select distinct specimen_id from main_core.fct_lab_specimens",
                "select distinct labevent_id from main_core.fct_lab_results"):
        ids |= {int(r[0]) for r in con.execute(sql).fetchall() if r[0] is not None}
    return {i for i in ids if i >= ID_NUMBER_FLOOR}
