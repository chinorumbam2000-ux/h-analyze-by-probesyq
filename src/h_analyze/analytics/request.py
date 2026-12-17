"""The typed request contract (docs/analytical-api-contract.md).

A request is a small JSON object. It names governed things only: metric keys, one TAT
definition or pathway, dimension keys and filter values. There is no field that can carry
SQL, a table name or a column name, and unknown fields are rejected, so nothing a caller
sends reaches the database except as a bound parameter value that was first matched
against the allowed values of a governed dimension.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from h_analyze.analytics.errors import AnalyticsError

REQUEST_FIELDS = (
    "metric", "metrics", "tat_definition", "pathway", "dimensions", "filters",
    "compare_to_target", "order_by", "limit", "audience",
)
AUDIENCES = ("internal", "public")
_TOKEN_SPLIT = re.compile(r"[^a-z0-9]+")


def is_calendar_name(name: str, terms: set[str]) -> bool:
    """True when a caller-supplied name asks for a calendar concept (date, month, weekday...).

    Matches the whole name or any of its tokens, so `month`, `by_month`, `date_range`,
    `admit_date` and `day-of-week` are all caught. Governed keys are checked BEFORE this,
    so a registered dimension such as `hour_of_day` is never mistaken for one.
    """
    low = name.lower()
    return low in terms or any(t in terms for t in _TOKEN_SPLIT.split(low) if t)


def calendar_error(name: str, message: str) -> AnalyticsError:
    return AnalyticsError(
        "calendar_analysis_unavailable", message,
        {"requested": name, "reason": "patient dates are shifted per patient (ADR-002)",
         "supported_alternatives": ["hour_of_day", "shift", "day_part", "acuity", "lab_priority",
                                    "care_unit", "lab_category", "arrival_mode"]},
    )


@dataclass(frozen=True)
class OrderBy:
    by: str
    direction: str = "desc"


@dataclass(frozen=True)
class QueryRequest:
    metrics: tuple[str, ...]
    tat_definition: str | None = None
    pathway: str | None = None
    dimensions: tuple[str, ...] = ()
    filters: tuple[tuple[str, tuple[str | int, ...]], ...] = ()
    compare_to_target: bool = False
    order_by: OrderBy | None = None
    limit: int | None = None
    audience: str = "internal"
    extra: dict[str, Any] = field(default_factory=dict, compare=False, repr=False)

    # ------------------------------------------------------------------ parsing
    @classmethod
    def from_dict(cls, data: Any, *, known_names: set[str], calendar_terms: set[str],
                  calendar_message: str) -> QueryRequest:
        """Parse the JSON shape. Calendar names are rejected first, then unknown fields.

        `known_names` are the governed metric and dimension keys: they are never treated
        as calendar names.
        """
        if isinstance(data, QueryRequest):
            return data
        if not isinstance(data, dict):
            raise AnalyticsError("invalid_request", "A request must be a JSON object.")

        # 1. Calendar concepts anywhere a caller can name something: rejected first.
        names: list[str] = [k for k in data if k not in REQUEST_FIELDS]
        dims_raw = data.get("dimensions") or []
        if isinstance(dims_raw, str):
            dims_raw = [dims_raw]
        filters_raw = data.get("filters") or {}
        metric_names = data.get("metrics", data.get("metric", []))
        if isinstance(metric_names, str):
            metric_names = [metric_names]
        if isinstance(metric_names, list):
            names += [m for m in metric_names if isinstance(m, str)]
        if isinstance(dims_raw, list):
            names += [d for d in dims_raw if isinstance(d, str)]
        if isinstance(filters_raw, dict):
            names += [f for f in filters_raw if isinstance(f, str)]
        order_raw = data.get("order_by")
        if isinstance(order_raw, dict) and isinstance(order_raw.get("by"), str):
            names.append(order_raw["by"])
        for n in names:
            if n in known_names:
                continue
            if is_calendar_name(str(n), calendar_terms):
                raise calendar_error(str(n), calendar_message)

        # 2. Unknown request fields.
        unknown = [k for k in data if k not in REQUEST_FIELDS]
        if unknown:
            raise AnalyticsError(
                "unknown_parameter", f"Unknown request field(s): {', '.join(map(str, unknown))}.",
                {"unknown": unknown, "allowed": list(REQUEST_FIELDS)},
            )

        # 3. Types.
        metrics_raw = data.get("metrics", [])
        if "metric" in data:
            if "metrics" in data:
                raise AnalyticsError("invalid_request", "Give metric or metrics, not both.")
            metrics_raw = [data["metric"]]
        if isinstance(metrics_raw, str):
            metrics_raw = [metrics_raw]
        if not isinstance(metrics_raw, list) or not metrics_raw \
                or not all(isinstance(m, str) for m in metrics_raw):
            raise AnalyticsError("invalid_request", "metrics must be a non-empty list of metric keys.")
        if not isinstance(dims_raw, list) or not all(isinstance(d, str) for d in dims_raw):
            raise AnalyticsError("invalid_request", "dimensions must be a list of dimension keys.")
        if len(set(dims_raw)) != len(dims_raw):
            raise AnalyticsError("invalid_request", "A dimension may be requested once.")
        if not isinstance(filters_raw, dict):
            raise AnalyticsError("invalid_filter", "filters must be an object {dimension: [values]}.")
        filters: list[tuple[str, tuple[str | int, ...]]] = []
        for k, vals in filters_raw.items():
            if not isinstance(vals, list):
                vals = [vals]
            if not vals:
                raise AnalyticsError("invalid_filter", f"Filter {k} has no values.", {"dimension": k})
            for v in vals:
                if isinstance(v, bool) or not isinstance(v, (str, int)):
                    raise AnalyticsError("invalid_filter_value",
                                         f"Filter values must be strings or integers ({k}).",
                                         {"dimension": k, "value": repr(v)})
            filters.append((str(k), tuple(dict.fromkeys(vals))))
        for k in ("tat_definition", "pathway"):
            if data.get(k) is not None and not isinstance(data[k], str):
                raise AnalyticsError("invalid_request", f"{k} must be a string code.")
        ctt = data.get("compare_to_target", False)
        if not isinstance(ctt, bool):
            raise AnalyticsError("invalid_request", "compare_to_target must be true or false.")
        order = None
        if order_raw is not None:
            if not isinstance(order_raw, dict) or not isinstance(order_raw.get("by"), str) \
                    or set(order_raw) - {"by", "direction"} \
                    or order_raw.get("direction", "desc") not in ("asc", "desc"):
                raise AnalyticsError("invalid_order",
                                     "order_by must be {by: <metric or dimension>, direction: asc|desc}.")
            order = OrderBy(order_raw["by"], order_raw.get("direction", "desc"))
        limit = data.get("limit")
        if limit is not None and (isinstance(limit, bool) or not isinstance(limit, int)):
            raise AnalyticsError("invalid_limit", "limit must be an integer.")
        audience = data.get("audience", "internal")
        if audience not in AUDIENCES:
            raise AnalyticsError("invalid_request", f"audience must be one of {AUDIENCES}.")
        return cls(
            metrics=tuple(metrics_raw), tat_definition=data.get("tat_definition"),
            pathway=data.get("pathway"), dimensions=tuple(dims_raw),
            filters=tuple(sorted(filters)), compare_to_target=ctt, order_by=order,
            limit=limit, audience=audience,
        )

    # ------------------------------------------------------------------ canonical form
    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"metrics": list(self.metrics)}
        if self.tat_definition:
            out["tat_definition"] = self.tat_definition
        if self.pathway:
            out["pathway"] = self.pathway
        if self.dimensions:
            out["dimensions"] = list(self.dimensions)
        if self.filters:
            out["filters"] = {k: list(v) for k, v in self.filters}
        if self.compare_to_target:
            out["compare_to_target"] = True
        if self.order_by:
            out["order_by"] = {"by": self.order_by.by, "direction": self.order_by.direction}
        if self.limit is not None:
            out["limit"] = self.limit
        out["audience"] = self.audience
        return out

    def canonical_json(self) -> str:
        return json.dumps(self.to_dict(), sort_keys=True, separators=(",", ":"), default=str)
