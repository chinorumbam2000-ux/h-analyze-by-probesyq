"""Ask H-Analyze registry and evidence (ADR-010, docs/ask-h-analyze.md).

The intent registry is validated statically against the metric registry and the dashboard
products; the export re-publishes evidence objects of the protected results only; and the
independent scanner rejects any evidence object that is not a shown published cell.
"""
from __future__ import annotations

import copy
import json

import pytest

from h_analyze.analytics.ask import (
    ALLOWED_DIGITS,
    ask_problems,
    evidence_path,
    load_ask,
    load_golden,
    parse_ref,
)
from h_analyze.analytics.evidence import evidence_from_result, unavailable_cells
from h_analyze.analytics.export import FORBIDDEN_KEYS, export_dashboard
from h_analyze.analytics.registry import load_registry
from h_analyze.analytics.safety import scan_directory, scan_documents


@pytest.fixture(scope="module")
def reg():
    return load_registry()


@pytest.fixture()
def ask():
    return copy.deepcopy(load_ask())


def _intent(ask: dict, key: str) -> dict:
    return next(i for i in ask["intents"] if i["key"] == key)


# ----------------------------------------------------------------------------- static registry
def test_registry_is_valid(reg, ask):
    assert ask_problems(ask, reg, load_golden()) == []


def test_registry_covers_every_question_class_and_has_6_to_10_starters(ask):
    classes = {i["class"] for i in ask["intents"]}
    assert set(ask["classes"]) <= classes
    assert 6 <= len(ask["starters"]) <= 10


def test_golden_set_is_large_and_varied():
    cases = load_golden()
    turns = sum(len(c.get("conversation") or [None]) for c in cases)
    assert turns >= 50
    kinds = {t["expect"]["kind"] for c in cases for t in (c.get("conversation") or [c])}
    assert kinds == {"answer", "clarify", "decline"}


def test_an_unknown_metric_is_refused(reg, ask):
    _intent(ask, "ed_los_overall")["statistics"]["median"] = "made_up_metric"
    assert any("made_up_metric" in p for p in ask_problems(ask, reg))


def test_a_metric_the_source_visual_does_not_request_is_refused(reg, ask):
    _intent(ask, "ed_los_overall")["statistics"]["median"] = "lab_specimen_volume"
    assert any("lab_specimen_volume" in p for p in ask_problems(ask, reg))


def test_an_unknown_concept_is_refused(reg, ask):
    _intent(ask, "ed_los_overall")["match"]["all"].append("no_such_concept")
    assert any("no_such_concept" in p for p in ask_problems(ask, reg))


def test_an_unknown_visual_is_refused(reg, ask):
    _intent(ask, "ed_los_overall")["source"] = {"product": "ed_flow", "visual": "no_such_visual"}
    assert any("ed_los_overall" in p and "published visual" in p for p in ask_problems(ask, reg))


def test_hard_coded_numbers_in_answer_text_are_refused(reg, ask):
    _intent(ask, "method_median")["answer"] = "The median ED length of stay is 350.5 minutes."
    assert any("method_median" in p and "hard-coded number" in p for p in ask_problems(ask, reg))


def test_digit_rule_allows_only_percentile_names_and_adr_numbers():
    assert ALLOWED_DIGITS.sub("", "P90s, P10 and ADR-008") == ",  and "
    assert ALLOWED_DIGITS.sub("", "350.5 minutes") == "350.5 minutes"


def test_an_unknown_placeholder_reference_is_refused(reg, ask):
    bad = "{ev:workflow_bottlenecks/no_such_visual:stage_mean_minutes}"
    _intent(ask, "method_add_up")["points"].append(bad)
    assert any("no_such_visual" in p for p in ask_problems(ask, reg))


def test_parse_ref():
    r = parse_ref("data_quality/exclusion_reasons@ED_ARRIVAL_TO_ADMISSION:tat_excluded_volume"
                  "|exclusion_reason=x")
    assert r == {"product": "data_quality", "visual": "exclusion_reasons",
                 "series": "ED_ARRIVAL_TO_ADMISSION",
                 "metric": "tat_excluded_volume", "dim": "exclusion_reason", "value": "x"}
    assert parse_ref("not a ref") is None


def test_calendar_response_is_the_policy_sentence(ask):
    calendar = _intent(ask, ask["responses"]["calendar"])
    assert calendar["answer"].startswith(
        "MIMIC dates are shifted, so H-Analyze does not provide calendar-based trend analysis "
        "for this dataset")
    assert ask["responses"]["withheld"] == (
        "This result is withheld under H-Analyze's public small-cell disclosure policy.")


# ----------------------------------------------------------------------------- evidence helpers
def _result() -> dict:
    ok = lambda v, n: {"value": v, "n": n, "status": "ok", "display": f"{v} min"}  # noqa: E731
    withheld = {"value": None, "n": None, "status": "suppressed", "display": "Suppressed"}
    rows = [("ESI_2", "ESI 2", ok(358.0, 97)), ("ESI_4", "ESI 4", withheld), ("ESI_5", "ESI 5", withheld)]
    return {
        "query_id": "q_x", "request": {"metrics": ["tat_median_minutes"], "dimensions": ["acuity"]},
        "metrics": [{"key": "tat_median_minutes", "display_name": "Median TAT", "unit": "minutes"}],
        "definition": None, "dimensions": [{"key": "acuity", "label": "Acuity"}], "filters_applied": [],
        "rows": [{"dimensions": {"acuity": {"value": c, "label": lab}},
                  "values": {"tat_median_minutes": cell}}
                 for c, lab, cell in rows],
        "totals": None, "truncated": False, "limitations": [],
        "data_tier": {"label": "Synthetic test fixture"},
    }


def test_no_evidence_for_withheld_cells_and_unavailable_entries_carry_no_number():
    res = _result()
    ev = evidence_from_result(res)
    assert [e["dimensions"] for e in ev] == [{"acuity": "ESI 2"}]
    un = unavailable_cells(res)
    assert [u["dimensions"] for u in un] == [{"acuity": "ESI 4"}, {"acuity": "ESI 5"}]
    for u in un:
        assert u["status"] == "suppressed" and u["display"] == "Suppressed"
        assert not any(isinstance(v, (int, float)) and not isinstance(v, bool) for v in u.values())


def _docs(evidence: list[dict], unavailable: list[dict] | None = None) -> dict:
    res = _result()
    return {
        "registry.json": {"disclosure": {"public_min_cell_size": 11}, "metrics": {}},
        "products/ed_flow.json": {"visuals": [{"key": "v", "result": res}]},
        "ask/evidence/ed_flow/v.json": {"results": [{"query_id": "q_x", "evidence": evidence,
                                                      "unavailable": unavailable or []}]},
    }


def _ev(**over) -> dict:
    e = {"metric": "tat_median_minutes", "value": 358.0, "display": "358.0 min", "sample_size": 97,
         "dimensions": {"acuity": "ESI 2"}, "scope": "row", "source_query_id": "q_x"}
    return {**e, **over}


def test_scanner_accepts_evidence_backed_by_a_shown_cell():
    assert scan_documents(_docs([_ev()])) == []


@pytest.mark.parametrize("planted", [
    _ev(value=359.0),                                   # a different number
    _ev(sample_size=98),                                # a different n
    _ev(dimensions={"acuity": "ESI 4"}, value=401.0),   # a withheld cell's value
    _ev(source_query_id="q_unpublished"),               # a result that was never published
    _ev(scope="total", dimensions={}, value=350.5),     # a total the result does not publish
])
def test_scanner_catches_planted_evidence(planted):
    problems = scan_documents(_docs([_ev(), planted]))
    assert any("not backed by a shown published cell" in p for p in problems), problems


def test_scanner_catches_numbers_in_unavailable_entries():
    un = [{"metric": "tat_median_minutes", "dimensions": {"acuity": "ESI 4"}, "status": "suppressed", "n": 6}]
    assert any("unavailable-cell entry" in p for p in scan_documents(_docs([_ev()], un)))


# ----------------------------------------------------------------------------- export (fixtures)
def test_export_publishes_the_registry_and_evidence_from_protected_results(fixture_build, tmp_path):
    out = tmp_path / "dashboard"
    manifest = export_dashboard(fixture_build["db"], out)
    assert "ask/registry.json" in manifest["files"]
    reg_doc = json.loads((out / "ask/registry.json").read_text(encoding="utf-8"))
    assert reg_doc["format"] == "h-analyze-ask-registry"
    assert reg_doc["intents"] == load_ask()["intents"]
    assert reg_doc["page_filters"]["lab_performance"]
    for key, path in reg_doc["evidence_files"].items():
        product, visual = key.split("/")
        assert path == evidence_path(product, visual)
        assert path in manifest["files"]
    problems, n = scan_directory(out)
    assert n >= len(manifest["files"])
    assert problems == []
    # No identifier or timestamp field anywhere in the Ask files (limitation prose may name a
    # source column, as on the dashboard pages; values and keys may not).
    for p in (p for p in manifest["files"] if p.startswith("ask/")):
        raw = (out / p).read_bytes()
        assert not (set(_keys(json.loads(raw))) & FORBIDDEN_KEYS), p
        for forbidden in (b"subject_id", b"_ts_shifted", b"SELECT "):
            assert forbidden not in raw, p


def _keys(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield k
            yield from _keys(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _keys(v)
