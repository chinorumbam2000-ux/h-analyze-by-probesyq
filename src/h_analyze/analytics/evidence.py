"""Evidence objects for a future AI analyst (no LLM here; ADR-007).

An evidence object is one governed number with everything needed to state it honestly:
the finding as a plain sentence, the metric, value, comparison, grouping, sample size,
quality context, limitations, tier and the query id that reproduces it. A future
analyst may only phrase findings from evidence objects; it never sees rows.
Withheld (small-cell) and missing values produce no evidence.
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


def evidence_from_result(result: dict[str, Any], *, max_items: int = 100) -> list[dict[str, Any]]:
    metrics = {m["key"]: m for m in result["metrics"]}
    qc = result.get("quality_context") or {}
    quality = None
    if qc.get("available"):
        quality = {k: (qc[k] or {}).get("display") for k in ("population", "eligible", "excluded",
                                                          "exclusion_rate", "flagged_eligible")}
    limitations = [x["text"] for x in result["limitations"]]
    out: list[dict[str, Any]] = []
    for row in result["rows"]:
        for key, cell in row["values"].items():
            if cell["status"] not in ("ok", "below_display_min_n"):
                continue
            target = (row.get("target") or {}).get(key)
            out.append({
                "finding": _sentence(metrics[key], result.get("definition"), row["dimensions"],
                                     result["filters_applied"], cell, target),
                "metric": key,
                "value": cell["value"],
                "unit": metrics[key]["unit"],
                "comparison": target,
                "dimensions": {k: v["label"] for k, v in row["dimensions"].items()},
                "filters": {f["dimension"]: [x["value"] for x in f["values"]]
                            for f in result["filters_applied"]},
                "sample_size": cell["n"],
                "stability": "unstable_small_n" if cell["status"] == "below_display_min_n" else "ok",
                "quality_context": quality,
                "limitations": limitations,
                "data_tier": result["data_tier"]["label"],
                "source_query_id": result["query_id"],
            })
            if len(out) >= max_items:
                return out
    return out
