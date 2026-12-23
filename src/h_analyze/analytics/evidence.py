"""Evidence objects: the only numbers Ask H-Analyze may state (ADR-007, ADR-010).

An evidence object is one governed number with everything needed to state it honestly:
the finding as a plain sentence, the metric, value, display text, comparison (demo
target), grouping, sample size, quality context, limitations, tier and the query id that
reproduces it. Ask H-Analyze (and any future analyst) may only phrase findings from
evidence objects; it never sees rows. Withheld (small-cell) and missing values produce no
evidence; `unavailable_cells` lists them by label only.
"""

from __future__ import annotations

from typing import Any


def _sentence(metric: dict[str, Any], definition: dict[str, Any] | None, dims: dict[str, Any],
              filters: list[dict[str, Any]], cell: dict[str, Any], target: dict[str, Any] | None) -> str:
    subject = metric["display_name"]
    if definition:
        subject += f" ({definition.get('display_name')})"
    where = [f"{k.replace('_', ' ')} {v['label']}" for k, v in dims.items()]
    where += [f"{f['label'].lower()} in {', '.join(x['label'] for x in f['values'])}" for f in filters]
    text = subject + (f" for {', '.join(where)}" if where else "")
    text += f" is {cell['display']} (n = {cell['n']:,})"
    if target and target.get("target_code"):
        status = target["status_label"].lower()
        text += (f"; {status} against {target['target_code']} "
                 f"({target['threshold']:g} min, {target['target_type']})")
    if cell["status"] == "below_display_min_n":
        text += "; below the display minimum n, treat as unstable"
    return text + "."


SHOWN = ("ok", "below_display_min_n")


def evidence_from_result(result: dict[str, Any], *, max_items: int = 100,
                         include_totals: bool = False) -> list[dict[str, Any]]:
    """One evidence object per shown cell of a governed result (withheld and empty cells give none).

    `include_totals` adds the result's totals row (scope "total", no dimensions): a breakdown's
    overall figure, e.g. the P10-P90 of all eligible stays beside the per-acuity box plot.
    """
    metrics = {m["key"]: m for m in result["metrics"]}
    qc = result.get("quality_context") or {}
    quality = None
    if qc.get("available"):
        quality = {k: (qc[k] or {}).get("display") for k in ("population", "eligible", "excluded",
                                                          "exclusion_rate", "flagged_eligible")}
    limitations = [x["text"] for x in result["limitations"]]
    rows = [("row", r) for r in result["rows"]]
    if include_totals and result.get("totals"):
        rows.append(("total", {**result["totals"], "dimensions": {}}))
    out: list[dict[str, Any]] = []
    for scope, row in rows:
        for key, cell in row["values"].items():
            if cell["status"] not in SHOWN:
                continue
            target = (row.get("target") or {}).get(key)
            item = {
                "finding": _sentence(metrics[key], result.get("definition"), row["dimensions"],
                                     result["filters_applied"], cell, target),
                "metric": key,
                "value": cell["value"],
                "display": cell["display"],
                "unit": metrics[key]["unit"],
                "comparison": target,
                "dimensions": {k: v["label"] for k, v in row["dimensions"].items()},
                "dimension_values": {k: v["value"] for k, v in row["dimensions"].items()},
                "filters": {f["dimension"]: [x["value"] for x in f["values"]]
                            for f in result["filters_applied"]},
                "sample_size": cell["n"],
                "stability": "unstable_small_n" if cell["status"] == "below_display_min_n" else "ok",
                "scope": scope,
                "quality_context": quality,
                "limitations": limitations,
                "data_tier": result["data_tier"]["label"],
                "source_query_id": result["query_id"],
            }
            if cell.get("disclosure"):
                item["disclosure"] = cell["disclosure"]
            out.append(item)
            if len(out) >= max_items:
                return out
    return out


def unavailable_cells(result: dict[str, Any]) -> list[dict[str, Any]]:
    """Cells of a result that are NOT shown, as labels only: never a value, n or position hint.

    Lets a caller say "ESI 4 is withheld" or "no Blood Gas specimen is eligible" instead of
    silently dropping the group. The status is the public one ("suppressed", the display
    minimum, or no data); a withheld cell's reason (primary or complementary) is not exposed.
    """
    out = []
    for row in result["rows"]:
        for key, cell in row["values"].items():
            if cell["status"] in SHOWN:
                continue
            out.append({
                "metric": key,
                "dimensions": {k: v["label"] for k, v in row["dimensions"].items()},
                "dimension_values": {k: v["value"] for k, v in row["dimensions"].items()},
                "status": cell["status"],
                "display": cell["display"],
            })
    return out
