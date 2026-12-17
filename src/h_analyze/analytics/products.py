"""Dashboard data products: governed requests per page visual (analytics/metrics/products.yml).

A product is computed, never hand-made: every visual is a request run by the same query
engine as any caller, so the dashboard cannot hold a metric the registry does not define.
"""

from __future__ import annotations

from typing import Any

from h_analyze.analytics.engine import AnalyticsEngine
from h_analyze.analytics.errors import AnalyticsError


def visual_requests(visual: dict[str, Any], audience: str) -> list[tuple[str | None, str | None, dict]]:
    """(vary parameter, vary value, request) for each run of a visual."""
    base = {**visual["request"], "audience": audience}
    vary = visual.get("vary") or {}
    if not vary:
        return [(None, None, base)]
    (name, values), = vary.items()
    return [(name, v, {**base, name: v}) for v in values]


def run_visual(engine: AnalyticsEngine, visual: dict[str, Any], audience: str = "internal") -> dict[str, Any]:
    out: dict[str, Any] = {k: visual.get(k) for k in ("key", "title", "visual", "question", "why", "note")}
    runs = visual_requests(visual, audience)
    if runs[0][0] is None:
        out["result"] = engine.query(runs[0][2])
        return out
    series = []
    for name, value, req in runs:
        res = engine.query(req)
        label = (res.get("definition") or {}).get("display_name", value)
        series.append({"parameter": name, "value": value, "label": label, "result": res})
    out["series"] = series
    return out


def run_product(engine: AnalyticsEngine, key: str, audience: str = "internal") -> dict[str, Any]:
    reg = engine.registry
    try:
        product = reg.product(key)
    except KeyError:
        raise AnalyticsError("invalid_request", f"Unknown product {key!r}.",
                             {"products": [p["key"] for p in reg.products]}) from None
    tier = engine.data_tier()
    return {
        "product": key,
        "title": product["title"],
        "purpose": product["purpose"],
        "audience": audience,
        "data_tier": {k: tier[k] for k in ("code", "label", "scope_note")},
        "generated_from": engine.generated_from(),
        "visuals": [run_visual(engine, v, audience) for v in product["visuals"]],
    }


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
