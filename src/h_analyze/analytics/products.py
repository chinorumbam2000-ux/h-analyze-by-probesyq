"""Dashboard data products: governed requests per page visual (analytics/metrics/products.yml).

A product is computed, never hand-made: every visual is a request run by the same query
engine as any caller, so the dashboard cannot hold a metric the registry does not define.
"""

from __future__ import annotations

from typing import Any

from h_analyze.analytics.disclosure import protect
from h_analyze.analytics.engine import AnalyticsEngine, QueryRun
from h_analyze.analytics.errors import AnalyticsError


def visual_requests(visual: dict[str, Any], audience: str) -> list[tuple[str | None, str | None, dict]]:
    """(vary parameter, vary value, request) for each run of a visual."""
    base = {**visual["request"], "audience": audience}
    vary = visual.get("vary") or {}
    if not vary:
        return [(None, None, base)]
    (name, values), = vary.items()
    return [(name, v, {**base, name: v}) for v in values]


def visual_runs(engine: AnalyticsEngine, visual: dict[str, Any], audience: str,
                filters: dict[str, list[Any]] | None = None) -> list[tuple[str | None, str | None, QueryRun]]:
    """Compute every run of a visual, optionally with extra filters (a dashboard slice)."""
    out = []
    for name, value, req in visual_requests(visual, audience):
        if filters:
            req = {**req, "filters": {**(req.get("filters") or {}), **filters}}
        out.append((name, value, engine.run(req)))
    return out


def assemble_visual(engine: AnalyticsEngine, visual: dict[str, Any],
                    runs: list[tuple[str | None, str | None, QueryRun]]) -> dict[str, Any]:
    """Finalize the runs (ordering, truncation) and shape the visual document."""
    out: dict[str, Any] = {k: visual.get(k) for k in ("key", "title", "visual", "question", "why", "note")}
    if runs[0][0] is None:
        out["result"] = engine.finalize(runs[0][2])
        return out
    series = []
    for name, value, run in runs:
        res = engine.finalize(run)
        label = (res.get("definition") or {}).get("display_name", value)
        series.append({"parameter": name, "value": value, "label": label, "result": res})
    out["series"] = series
    return out


def run_visual(engine: AnalyticsEngine, visual: dict[str, Any], audience: str = "internal") -> dict[str, Any]:
    runs = visual_runs(engine, visual, audience)
    if audience == "public":
        protect(engine, [r for _n, _v, r in runs])
    return assemble_visual(engine, visual, runs)


def run_product(engine: AnalyticsEngine, key: str, audience: str = "internal") -> dict[str, Any]:
    """One dashboard page. A public product is disclosure-protected as one unit (ADR-008)."""
    reg = engine.registry
    try:
        product = reg.product(key)
    except KeyError:
        raise AnalyticsError("invalid_request", f"Unknown product {key!r}.",
                             {"products": [p["key"] for p in reg.products]}) from None
    tier = engine.data_tier()
    computed = [(v, visual_runs(engine, v, audience)) for v in product["visuals"]]
    report = None
    if audience == "public":
        report = protect(engine, [r for _v, runs in computed for _n, _val, r in runs])
    doc = {
        "product": key,
        "title": product["title"],
        "purpose": product["purpose"],
        "audience": audience,
        "data_tier": {k: tier[k] for k in ("code", "label", "scope_note")},
        "generated_from": engine.generated_from(),
        "visuals": [assemble_visual(engine, v, runs) for v, runs in computed],
    }
    if report is not None:
        doc["disclosure"] = report.to_dict()
    return doc


def product_problems(engine: AnalyticsEngine) -> list[str]:
    """Every product request must be accepted by the engine against this warehouse."""
    problems = []
    for p in engine.registry.products:
        for v in p["visuals"]:
            for _name, _value, req in visual_requests(v, "public"):
                try:
                    engine.validate(req)
                except AnalyticsError as exc:
                    problems.append(f"product {p['key']} visual {v['key']}: {exc.code}: {exc.message}")
    return problems
