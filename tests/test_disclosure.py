"""Public disclosure control (ADR-008): primary + complementary suppression and the safety scan.

The tests check the published output from the outside, not the suppression code's own
bookkeeping: a withheld count must not come back by subtracting shown groups from a shown or
internally known total, withheld cells carry no number, rankings do not place them, and the
independent scanner catches each kind of leak when one is planted.
"""

from __future__ import annotations

import json
import random
from fractions import Fraction

import numpy as np
import pytest

from h_analyze.analytics.disclosure import in_row_space
from h_analyze.analytics.engine import AnalyticsEngine
from h_analyze.analytics.evidence import evidence_from_result
from h_analyze.analytics.export import export_dashboard
from h_analyze.analytics.safety import scan_directory, scan_documents, warehouse_entity_ids
from h_analyze.paths import warehouse_path

LAB_FIRST = "LAB_COLLECT_TO_FIRST_RESULT"
WITHHELD = {"value": None, "n": None, "status": "suppressed", "display": "Suppressed"}


# ----------------------------------------------------------------------------- exact algebra
def _rank(rows: list[list[Fraction]]) -> int:
    m = [r[:] for r in rows]
    rank, cols = 0, len(m[0]) if m else 0
    for c in range(cols):
        piv = next((i for i in range(rank, len(m)) if m[i][c] != 0), None)
        if piv is None:
            continue
        m[rank], m[piv] = m[piv], m[rank]
        for i in range(len(m)):
            if i != rank and m[i][c] != 0:
                f = m[i][c] / m[rank][c]
                m[i] = [a - f * b for a, b in zip(m[i], m[rank], strict=True)]
        rank += 1
    return rank


def _exact_in_row_space(displayed: np.ndarray, target: np.ndarray) -> bool:
    d = [[Fraction(int(x)) for x in row] for row in displayed]
    t = [Fraction(int(x)) for x in target]
    if not d:
        return not any(t)
    return _rank(d) == _rank([*d, t])


def test_modular_audit_matches_exact_rational_elimination():
    rng = random.Random(8)
    checked = derivable = 0
    for _ in range(300):
        n_rows, n_atoms = rng.randint(0, 7), rng.randint(1, 8)
        displayed = np.array([[rng.choice([0, 0, 1, 1, 2]) for _ in range(n_atoms)] for _ in range(n_rows)],
                             dtype=np.int64).reshape(n_rows, n_atoms)
        targets = [np.array([rng.choice([0, 1]) for _ in range(n_atoms)], dtype=np.int64) for _ in range(3)]
        if n_rows:  # also plant one target that IS a combination of displayed rows
            targets.append(displayed[0] - displayed[-1] if n_rows > 1 else displayed[0])
        got = in_row_space(displayed, np.vstack(targets))
        for t, g in zip(targets, got, strict=True):
            exact = _exact_in_row_space(displayed, t)
            assert bool(g) == exact
            checked += 1
            derivable += exact
    assert checked > 900 and 0 < derivable < checked


def test_subtraction_is_detected():
    # Groups A, B, C; total and A, B shown -> C is derivable; withholding B as well hides it.
    total, a, b, c = [1, 1, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1]
    assert in_row_space(np.array([total, a, b]), np.array([c]))[0]
    assert not in_row_space(np.array([total, a]), np.array([c]))[0]
    # ...but the pair's sum is then derivable, which the line-sum rule protects when small.
    assert in_row_space(np.array([total, a]), np.array([[0, 1, 1]]))[0]


# ----------------------------------------------------------------------------- fixture engine
@pytest.fixture(scope="module")
def engine(fixture_build):
    eng = AnalyticsEngine(fixture_build["db"])
    yield eng
    eng.close()


def _q(engine, **request):
    return engine.query(request)


def test_withheld_cells_have_one_form_and_no_number(engine):
    r = _q(engine, metrics=["tat_eligible_volume", "tat_median_minutes", "tat_within_target_rate"],
           tat_definition=LAB_FIRST, dimensions=["lab_priority"], audience="public")
    withheld = [c for row in r["rows"] for c in row["values"].values() if c["status"] == "suppressed"]
    assert withheld and all(c == WITHHELD for c in withheld)
    assert all("k" not in c for row in r["rows"] for c in row["values"].values())  # no numerators


def test_no_evidence_for_withheld_cells(engine):
    r = _q(engine, metrics=["tat_eligible_volume", "tat_median_minutes"], tat_definition=LAB_FIRST,
           dimensions=["lab_priority"], audience="public")
    withheld = {(row["dimensions"]["lab_priority"]["value"], m) for row in r["rows"]
                for m, c in row["values"].items() if c["status"] == "suppressed"}
    assert withheld
    evidence = evidence_from_result(r)
    assert not {(e["dimensions"].get("lab_priority"), e["metric"]) for e in evidence} & {
        (label, m) for label, m in withheld}
    assert all(e["value"] is not None and e["sample_size"] is not None for e in evidence)


def test_internal_calculations_are_unchanged(engine):
    internal = _q(engine, metrics=["tat_eligible_volume"], tat_definition=LAB_FIRST,
                  dimensions=["lab_priority"])
    vals = {row["dimensions"]["lab_priority"]["value"]: row["values"]["tat_eligible_volume"]["value"]
            for row in internal["rows"]}
    assert vals["STAT"] == 5 and all(c["status"] != "suppressed" for row in internal["rows"]
                                     for c in row["values"].values())


# ----------------------------------------------------------------------------- safety scanner
def _registry() -> dict:
    return {
        "disclosure": {"public_min_cell_size": 11, "suppressed_status": "suppressed",
                       "suppressed_display": "Suppressed", "accounting_metrics": ["tat_eligible_volume"],
                       "accounting_dimensions": ["exclusion_reason"]},
        "metrics": {"tat_eligible_volume": {"type": "count", "disclosure": "patient_derived"},
                    "tat_within_target_rate": {"type": "rate", "disclosure": "patient_derived"}},
    }


def _result(cells: list[dict], total: dict | None = None) -> dict:
    return {"result": {
        "request": {"metrics": ["tat_eligible_volume"], "dimensions": ["acuity"]},
        "rows": [{"dimensions": {"acuity": {"value": f"G{i}", "label": f"G{i}"}},
                  "values": {"tat_eligible_volume": c}} for i, c in enumerate(cells)],
        "totals": {"dimensions": {}, "values": {"tat_eligible_volume": total}} if total else None,
        "truncated": False,
    }}


def _ok(v: int) -> dict:
    return {"value": v, "n": v, "status": "ok", "display": str(v)}


def _scan(doc: dict) -> list[str]:
    return scan_documents({"registry.json": _registry(), "page.json": doc})


def test_scanner_accepts_a_safe_result():
    assert _scan(_result([_ok(40), _ok(30), dict(WITHHELD), dict(WITHHELD)], _ok(90))) == []


@pytest.mark.parametrize(
    ("doc", "expected"),
    [
        (_result([_ok(40), _ok(5)]), "shown patient-derived n of 5"),
        (_result([_ok(40), dict(WITHHELD)], _ok(45)), "one withheld cell beside a shown total"),
        (_result([_ok(40), {**WITHHELD, "n": 4}]), "withheld cell carries a number"),
        (_result([_ok(40), {**WITHHELD, "display": "<11"}, dict(WITHHELD)]), "label differs"),
        (_result([_ok(40), {**_ok(12), "k": 3}]), "numerator field"),
        (_result([_ok(40), {**_ok(3), "disclosure": "accounting"}]), "accounting marker outside"),
        ({"rows": [{"stay_id": 30000012}]}, "row-level or clinical field"),
        ({"rows": [{"arrival_ts_shifted": "x"}]}, "row-level or clinical field"),
        ({"rows": [{"valuenum": 7.4}]}, "row-level or clinical field"),
        ({"note": "seen on 2150-03-04"}, "calendar date text"),
    ],
)
def test_scanner_catches_planted_leaks(doc, expected):
    problems = _scan(doc)
    assert any(expected in p for p in problems), problems


def test_scanner_catches_a_small_rate_numerator():
    rate = {"value": 0.25, "n": 20, "status": "ok", "display": "25.0%"}
    doc = {"result": {"request": {"metrics": ["tat_within_target_rate"]},
                      "rows": [{"dimensions": {}, "values": {"tat_within_target_rate": rate}}]}}
    assert any("numerator of 5" in p for p in _scan(doc))


def test_scanner_catches_entity_ids_in_built_assets(tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "app.js").write_text('const x = {"stay_id": 1}; const y = 31234567;', "utf-8")
    problems, n = scan_directory(tmp_path, id_values={31234567})
    assert n == 1
    assert any("row-level field name 'stay_id'" in p for p in problems)
    assert any("equals a warehouse entity id" in p for p in problems)


# ----------------------------------------------------------------------------- demo snapshot
@pytest.fixture(scope="module")
def demo_snapshot(tmp_path_factory):
    db = warehouse_path("demo")
    if not db.exists():
        pytest.skip("demo warehouse not built (run `h-analyze build`)")
    out = tmp_path_factory.mktemp("snapshot") / "dashboard"
    manifest = export_dashboard(db, out)
    docs = {name: json.loads((out / name).read_text(encoding="utf-8")) for name in manifest["files"]}
    return db, out, manifest, docs


def _results(node):
    if isinstance(node, dict):
        if "rows" in node and "request" in node:
            yield node
        for v in node.values():
            yield from _results(v)
    elif isinstance(node, list):
        for v in node:
            yield from _results(v)


@pytest.mark.demo
def test_demo_snapshot_passes_the_independent_scan(demo_snapshot):
    db, out, manifest, _docs = demo_snapshot
    with AnalyticsEngine(db) as eng:
        ids = warehouse_entity_ids(eng.con)
    problems, n = scan_directory(out, id_values=ids)
    assert problems == [] and n == len(manifest["files"]) + 1
    audit = manifest["disclosure"]["audit"]
    assert audit["result"] == "passed" and audit["withheld_complementary"] > 0
    assert manifest["contains_row_level_data"] is False


@pytest.mark.demo
def test_demo_withheld_groups_cannot_be_recovered_by_subtraction(demo_snapshot):
    """For every complete 1-D public breakdown: (true total) - (shown groups) is 0 or >= 11.

    The true total comes from the internal engine, so this holds whether or not the total
    itself is published anywhere: the strongest form of "total minus displayed groups".
    """
    db, _out, _manifest, docs = demo_snapshot
    checked = 0
    with AnalyticsEngine(db) as eng:
        for name, doc in docs.items():
            for res in _results(doc):
                req = res["request"]
                if res.get("truncated") or len(req.get("dimensions") or []) != 1:
                    continue
                for mk in req["metrics"]:
                    cells = [row["values"][mk] for row in res["rows"]]
                    if not any(c["status"] == "suppressed" for c in cells):
                        continue
                    shown_n = sum(c["n"] or 0 for c in cells if c["status"] != "suppressed")
                    internal = {k: v for k, v in req.items() if k not in ("audience", "limit", "order_by")}
                    internal.update(metrics=[mk], dimensions=[])
                    total = eng.query(internal)["rows"][0]["values"][mk]["n"]
                    residual = total - shown_n
                    assert residual == 0 or residual >= eng.min_cell, (name, req, mk, residual)
                    checked += 1
    assert checked > 10


@pytest.mark.demo
def test_demo_ed_acuity_withholds_a_complement(demo_snapshot):
    _db, _out, _manifest, docs = demo_snapshot
    visual = next(v for v in docs["products/ed_flow.json"]["visuals"] if v["key"] == "ed_los_by_acuity")
    cells = {row["dimensions"]["acuity"]["value"]: row["values"]["tat_eligible_volume"]
             for row in visual["result"]["rows"]}
    assert cells["ESI_4"] == WITHHELD  # 2 stays: primary
    assert cells["NOT_RECORDED"] == WITHHELD  # 15 stays: withheld so ESI 4 is not 222 - shown
    assert [cells[k]["value"] for k in ("ESI_1", "ESI_2", "ESI_3")] == [18, 97, 90]


@pytest.mark.demo
def test_demo_rankings_place_withheld_rows_last(demo_snapshot):
    _db, _out, _manifest, docs = demo_snapshot
    checked = 0
    for doc in docs.values():
        for res in _results(doc):
            key = (res["request"].get("order_by") or {}).get("by")
            if key not in res["request"]["metrics"]:
                continue
            shown = [row["values"][key]["status"] != "suppressed" for row in res["rows"]]
            assert shown == sorted(shown, reverse=True)
            checked += 1
    assert checked
