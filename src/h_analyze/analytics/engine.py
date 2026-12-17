"""The controlled DuckDB query engine of the governed analytics layer (ADR-007).

    request (JSON) -> validate names, parameter, dimensions, filters (calendar rejected first)
                   -> resolve the governed source relation and eligibility scope
                   -> compile ONE parameterized SELECT from registry specs
                   -> execute on a read-only connection
                   -> apply targets and the disclosure policy
                   -> structured, JSON-compatible result (docs/analytical-api-contract.md)

What reaches SQL text comes from the registry only: identifiers that passed the registry's
identifier checks, and numeric constants (quantile, histogram edges) that passed its type
checks. Every caller value is a bound parameter, and only after it matched an allowed
value of a governed dimension. There is no code path that executes caller SQL.

Median and P90 are `quantile_cont` over the eligible detail rows of the requested group,
computed at query time. Nothing is pre-aggregated, averaged or re-combined.
"""

from __future__ import annotations

import datetime as dt
import decimal
import hashlib
import json
import re
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

import duckdb

from h_analyze.analytics.errors import AnalyticsError
from h_analyze.analytics.registry import (
    IDENT,
    RELATION,
    Condition,
    Dimension,
    Metric,
    Registry,
    Source,
    default_registry,
)
from h_analyze.analytics.request import QueryRequest, calendar_error, is_calendar_name
from h_analyze.analytics.targets import Target, evaluate, resolve_target

# Fixed lookup queries for request parameters. No caller input in the text.
_PARAMETER_SQL = {
    "tat_definitions": (
        "select tat_definition_code as code, display_name, workflow_type, population_code, "
        "population_label, population_rule, start_event, end_event, support_status, "
        "known_limitation from main_core.dim_tat_definition where is_active order by 1"
    ),
    "pathways": (
        "select pathway_code as code, any_value(pathway_label) as display_name, "
        "any_value(workflow_type) as workflow_type, any_value(population_code) as population_code, "
        "any_value(total_tat_definition_code) as total_tat_definition_code, "
        "string_agg(stage_code, ' > ' order by stage_order) as stages "
        "from main_core.dim_workflow_stage group by pathway_code order by 1"
    ),
}
_PARAMETER_ERROR = {"tat_definitions": "unknown_tat_definition", "pathways": "unknown_pathway"}

INTERPRETATION_ALLOWED = [
    "Describe this sample, with each value's n and the data tier label.",
    "Compare groups within one result descriptively.",
    "Compare a statistic with its stated target, naming the target type (demo targets are illustrative).",
]
INTERPRETATION_NOT_ALLOWED = [
    "Hospital-wide, population or benchmark claims from a demo or sample tier.",
    "Calendar trends of any kind (patient dates are shifted).",
    "Causal explanations of differences between groups.",
    "Averaging, summing or re-medianing medians or percentiles across groups.",
    "Patient-level inference or re-identification.",
]


def _ident(name: str) -> str:
    if not IDENT.match(name):  # registry validation makes this unreachable; defence in depth
        raise ValueError(f"refusing non-identifier {name!r}")
    return name


def _relation(name: str) -> str:
    if not RELATION.match(name):
        raise ValueError(f"refusing non-relation {name!r}")
    return name


def _num_literal(x: float | int) -> str:
    if isinstance(x, bool) or not isinstance(x, (int, float)):
        raise ValueError(f"refusing non-numeric constant {x!r}")
    return repr(float(x))


def to_json_value(v: Any) -> Any:
    if isinstance(v, decimal.Decimal):
        return float(v)
    if isinstance(v, float):
        return round(v, 6)
    if isinstance(v, (dt.datetime, dt.date)):
        return v.isoformat()
    return v


# ----------------------------------------------------------------------------- data classes
@dataclass
class ValidatedRequest:
    request: QueryRequest
    source: Source
    metrics: list[Metric]
    dimensions: list[Dimension]
    filters: list[tuple[Dimension, list[Any]]]
    param_value: str | None = None
    param_info: dict[str, Any] | None = None
    workflow_type: str | None = None
    population: str | None = None
    quality_metrics: list[Metric] = field(default_factory=list)


@dataclass
class CompiledQuery:
    sql: str
    params: list[Any]
    dimensions: list[Dimension]
    metrics: list[Metric]
    quality_metrics: list[Metric]
    limit: int


class _Sql:
    """Accumulates SQL text and its bound parameters in textual order."""

    def __init__(self) -> None:
        self.params: list[Any] = []

    def cond(self, c: Condition) -> str:
        if c.op == "any_true":
            return "(" + " or ".join(f"f.{_ident(col)} is true" for col in c.columns) + ")"
        col = f"f.{_ident(c.column or '')}"
        if c.op == "is_true":
            return f"{col} is true"
        if c.op == "is_false":
            return f"{col} is false"
        if c.op == "is_not_null":
            return f"{col} is not null"
        self.params.append(c.value)
        return {"eq": f"{col} = ?", "ne": f"{col} is distinct from ?", "gt": f"{col} > ?"}[c.op]

    def agg(self, expr: str, conds: tuple[Condition, ...]) -> str:
        if not conds:
            return expr
        return f"{expr} filter (where {' and '.join(self.cond(c) for c in conds)})"


# ----------------------------------------------------------------------------- engine
class AnalyticsEngine:
    """Governed, read-only analytical queries over one built warehouse."""

    def __init__(self, db_path: Path | str, registry: Registry | None = None):
        path = Path(db_path)
        if not path.exists():
            raise AnalyticsError("warehouse_unavailable",
                                 f"No warehouse at {path}. Run `h-analyze build` first.",
                                 {"path": str(path)})
        self.registry = registry or default_registry()
        self.con = duckdb.connect(str(path), read_only=True)
        self._allowed: dict[tuple[str, str], dict[str, tuple[Any, str]]] = {}
        self._params: dict[str, dict[str, dict[str, Any]]] = {}
        self._targets: list[Target] | None = None
        self._tier: str | None = None
        self._generated_from: dict[str, Any] | None = None
        policy = self.registry.policy
        self.calendar_terms = set(policy["calendar"]["forbidden_terms"])
        self.calendar_message = " ".join(policy["calendar"]["message"].split())
        self.limits = policy["request_limits"]
        self.min_cell = int(policy["disclosure"]["public_min_cell_size"])
        self.suppressed_display = policy["disclosure"]["suppressed_display"]

    # ------------------------------------------------------------------ lifecycle
    def close(self) -> None:
        self.con.close()

    def __enter__(self) -> AnalyticsEngine:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    # ------------------------------------------------------------------ warehouse facts
    def _fetch(self, sql: str, params: list[Any] | None = None) -> list[dict[str, Any]]:
        cur = self.con.execute(sql, params or [])
        cols = [d[0] for d in cur.description]
        return [dict(zip(cols, r, strict=True)) for r in cur.fetchall()]

    def parameter_values(self, lookup: str) -> dict[str, dict[str, Any]]:
        if lookup not in self._params:
            self._params[lookup] = {r["code"]: r for r in self._fetch(_PARAMETER_SQL[lookup])}
        return self._params[lookup]

    def targets(self) -> list[Target]:
        if self._targets is None:
            rel = _relation(self.registry.policy["targets"]["source_relation"])
            rows = self._fetch(f"select * from {rel} order by target_code")
            self._targets = [Target(
                target_code=r["target_code"], tat_definition_code=r["tat_definition_code"],
                segment_dimension=r["segment_dimension"], segment_value=r["segment_value"],
                threshold_minutes=float(r["threshold_minutes"]), comparison=r["comparison"],
                unit=r["unit"], target_type=r["target_type"], source_citation=r["source_citation"],
                applicability=r["applicability"], effective_context=r["effective_context"],
                amber_from_pct_of_threshold=float(r["amber_from_pct_of_threshold"]),
            ) for r in rows]
        return self._targets

    def data_tier(self) -> dict[str, Any]:
        if self._tier is None:
            tiers = [r["data_tier"] for r in self._fetch("select distinct data_tier from raw_meta.load_log")]
            if len(tiers) != 1:
                raise AnalyticsError("warehouse_unavailable",
                                     f"Warehouse mixes data tiers {tiers}; refusing to label results.")
            self._tier = tiers[0]
        spec = self.registry.policy["data_tiers"].get(self._tier, {})
        return {"code": self._tier, "label": spec.get("label", self._tier),
                "scope_note": " ".join(str(spec.get("scope_note", "")).split()),
                "public_export_allowed": bool(spec.get("public_export_allowed", False))}

    def generated_from(self) -> dict[str, Any]:
        if self._generated_from is None:
            run = self._fetch("select any_value(dbt_invocation_id) as dbt_invocation_id, "
                              "max(pipeline_run_completed_at) as completed_at "
                              "from main_ops.mart_pipeline_status")
            ds = self._fetch("select distinct dataset_key, dataset_version from raw_meta.load_log order by 1")
            self._generated_from = {
                "dbt_invocation_id": run[0]["dbt_invocation_id"] if run else None,
                "pipeline_run_completed_at": to_json_value(run[0]["completed_at"]) if run else None,
                "datasets": [{"dataset": r["dataset_key"], "version": r["dataset_version"]} for r in ds],
            }
        return self._generated_from

    def allowed_values(self, dim: Dimension, source: Source) -> dict[str, tuple[Any, str]]:
        """Allowed filter values of a dimension: str(value) -> (typed value, label)."""
        key = (dim.key, source.key)
        if key not in self._allowed:
            if dim.values:
                vals = {v: (v, label) for v, label in dim.values}
            elif dim.lookup:
                lk = dim.lookup
                rows = self.con.execute(
                    f"select distinct {_ident(lk.value)}, {_ident(lk.label)}, {_ident(lk.order)} "
                    f"from {_relation(lk.relation)} where {_ident(lk.value)} is not null order by 3, 1"
                ).fetchall()
                vals = {str(r[0]): (r[0], str(r[1])) for r in rows}
            else:
                col = _ident(dim.columns[source.key])
                rows = self.con.execute(
                    f"select distinct {col} from {_relation(source.relation)} "
                    f"where {col} is not null order by 1"
                ).fetchall()
                vals = {str(r[0]): (r[0], str(r[0])) for r in rows}
            self._allowed[key] = vals
        return self._allowed[key]

    # ------------------------------------------------------------------ validation
    def parse(self, request: dict[str, Any] | QueryRequest) -> QueryRequest:
        reg = self.registry
        return QueryRequest.from_dict(
            request, known_names=set(reg.metrics) | set(reg.dimensions),
            calendar_terms=self.calendar_terms, calendar_message=self.calendar_message,
        )

    def _dimension_error(self, dim: Dimension, vr: ValidatedRequest) -> str | None:
        src = vr.source
        if src.key not in dim.columns:
            return f"{dim.key} is not available for {src.key} metrics"
        if dim.workflow_types and vr.workflow_type and vr.workflow_type not in dim.workflow_types:
            return f"{dim.key} applies to {', '.join(dim.workflow_types)} workflows, not {vr.workflow_type}"
        if vr.population and vr.population in dim.exclude_populations:
            return f"{dim.key} is constant in population {vr.population}"
        if dim.only_tat_definitions and src.parameter and src.parameter.name == "tat_definition" \
                and vr.param_value not in dim.only_tat_definitions:
            return f"{dim.key} applies to {', '.join(dim.only_tat_definitions)} only"
        return None

    def validate(self, request: dict[str, Any] | QueryRequest) -> ValidatedRequest:
        reg = self.registry
        req = self.parse(request)

        unknown = [m for m in req.metrics if m not in reg.metrics]
        if unknown:
            raise AnalyticsError("unknown_metric", f"Unknown metric(s): {', '.join(unknown)}.",
                                 {"unknown": unknown, "see": "h-analyze metrics list"})
        if len(set(req.metrics)) != len(req.metrics):
            raise AnalyticsError("invalid_request", "A metric may be requested once.")
        if len(req.metrics) > self.limits["max_metrics"]:
            raise AnalyticsError("too_many_metrics", f"At most {self.limits['max_metrics']} metrics.")
        metrics = [reg.metrics[m] for m in req.metrics]
        sources = sorted({m.source for m in metrics})
        if len(sources) != 1:
            raise AnalyticsError("incompatible_metrics",
                                 "Metrics of one request must come from the same source.",
                                 {"sources": {m.key: m.source for m in metrics}})
        source = reg.sources[sources[0]]
        if req.audience == "public":
            private = [m.key for m in metrics if not m.public_demo_allowed]
            if private:
                raise AnalyticsError("not_public", f"Not available to a public audience: {private}.")

        vr = ValidatedRequest(request=req, source=source, metrics=metrics, dimensions=[], filters=[])

        # Parameter: exactly the one the source needs.
        param = source.parameter
        for name in ("tat_definition", "pathway"):
            if getattr(req, name) is not None and (param is None or param.name != name):
                raise AnalyticsError("unknown_parameter",
                                     f"{name} does not apply to {source.key} metrics.",
                                     {"parameter": name, "source": source.key})
        if param:
            value = getattr(req, param.name)
            if value is None:
                raise AnalyticsError("missing_parameter",
                                     f"{source.key} metrics need a {param.name}.",
                                     {"parameter": param.name,
                                      "allowed": sorted(self.parameter_values(param.lookup))})
            info = self.parameter_values(param.lookup).get(value)
            if info is None:
                raise AnalyticsError(_PARAMETER_ERROR[param.lookup], f"Unknown {param.name} {value!r}.",
                                     {"allowed": sorted(self.parameter_values(param.lookup))})
            vr.param_value, vr.param_info = value, info
            vr.workflow_type = info.get("workflow_type")
            vr.population = info.get("population_code")
        else:
            vr.workflow_type = source.workflow_type

        # Dimensions.
        if len(req.dimensions) > self.limits["max_dimensions"]:
            raise AnalyticsError("too_many_dimensions",
                                 f"At most {self.limits['max_dimensions']} grouping dimensions.")
        for key in req.dimensions:
            dim = self._known_dimension(key)
            err = self._dimension_error(dim, vr)
            if err:
                raise AnalyticsError("invalid_dimension_for_metric", err + ".",
                                     {"dimension": key, "source": source.key,
                                      "tat_definition": vr.param_value if param else None})
            vr.dimensions.append(dim)
        for m in metrics:
            if m.requires_dimension and m.requires_dimension not in req.dimensions:
                raise AnalyticsError("missing_required_dimension",
                                     f"{m.key} is only meaningful grouped by {m.requires_dimension}.",
                                     {"metric": m.key, "dimension": m.requires_dimension})

        # Filters: every value must be an allowed value of a filterable, applicable dimension.
        for key, values in req.filters:
            dim = self._known_dimension(key)
            err = self._dimension_error(dim, vr)
            if err:
                raise AnalyticsError("invalid_dimension_for_metric", f"Filter: {err}.",
                                     {"dimension": key, "source": source.key})
            if not dim.filterable:
                raise AnalyticsError("invalid_filter", f"{key} can be grouped by but not filtered on.")
            if len(values) > self.limits["max_filter_values"]:
                raise AnalyticsError("invalid_filter",
                                     f"At most {self.limits['max_filter_values']} values per filter.")
            allowed = self.allowed_values(dim, source)
            typed = []
            for v in values:
                hit = allowed.get(str(v))
                if hit is None:
                    raise AnalyticsError(
                        "invalid_filter_value", f"{v!r} is not an allowed value of {key}.",
                        {"dimension": key, "value": str(v),
                         "allowed_sample": list(allowed)[:25], "n_allowed": len(allowed)})
                typed.append(hit[0])
            vr.filters.append((dim, typed))

        # Ordering, limit, targets.
        if req.order_by and req.order_by.by not in req.metrics and req.order_by.by not in req.dimensions:
            raise AnalyticsError("invalid_order", "order_by must name a requested metric or dimension.",
                                 {"by": req.order_by.by})
        if req.limit is not None and not 1 <= req.limit <= self.limits["max_limit"]:
            raise AnalyticsError("invalid_limit", f"limit must be between 1 and {self.limits['max_limit']}.")
        if req.compare_to_target and not (param and param.name == "tat_definition"):
            raise AnalyticsError("target_not_available",
                                 "Target comparison is defined for TAT metrics (with a tat_definition).")

        if source.quality_metrics and all(d.quality_context for d in vr.dimensions):
            vr.quality_metrics = [reg.metrics[k] for k in source.quality_metrics]
        return vr

    def _known_dimension(self, key: str) -> Dimension:
        dim = self.registry.dimensions.get(key)
        if dim is None:
            if is_calendar_name(key, self.calendar_terms):
                raise calendar_error(key, self.calendar_message)
            raise AnalyticsError("unknown_dimension", f"Unknown dimension {key!r}.",
                                 {"dimension": key, "see": "h-analyze metrics list"})
        return dim

    # ------------------------------------------------------------------ compilation
    def compile(self, request: dict[str, Any] | QueryRequest) -> CompiledQuery:
        return self._compile(self.validate(request))

    def _dimension_sql(self, i: int, dim: Dimension, src: Source, q: _Sql,
                       joins: list[str]) -> tuple[str, str, str]:
        """(value, label, order) expressions of a dimension; appends its join if any."""
        col = f"f.{_ident(dim.columns[src.key])}"
        alias = f"d{i}"
        if dim.computed == "duration_bin":
            edges = self.registry.duration_bin_edges
            parts = [f"when {col} is null then null"]
            parts += [f"when {col} < {_num_literal(hi)} then {_num_literal(lo)}"
                      for lo, hi in zip(edges, edges[1:], strict=False)]
            expr = f"case {' '.join(parts)} else {_num_literal(edges[-1])} end"
            return expr, expr, expr
        if dim.lookup:
            lk = dim.lookup
            joins.append(f"left join {_relation(lk.relation)} {alias} "
                         f"on {alias}.{_ident(lk.join_key)} = {col}")
            return (f"{alias}.{_ident(lk.value)}", f"{alias}.{_ident(lk.label)}",
                    f"{alias}.{_ident(lk.order)}")
        if dim.values:
            rows = ", ".join("(?, ?)" for _ in dim.values)
            for pos, (v, _label) in enumerate(dim.values):
                q.params += [v, pos]
            joins.append(f"left join (select * from (values {rows}) as v(value, sort_order)) {alias} "
                         f"on {alias}.value = {col}")
            return col, col, f"{alias}.sort_order"
        return col, col, col

    def _metric_sql(self, m: Metric, q: _Sql) -> tuple[str, str, str | None]:
        """(value, n, disclosure-count) expressions of a metric."""
        v = f"f.{_ident(m.value_field)}" if m.value_field else None
        a = m.aggregation
        k = None
        if a == "count":
            value = q.agg("count(*)", m.scope)
            n = None
        elif a == "count_distinct":
            value = q.agg(f"count(distinct {v})", m.scope)
            n = None
        elif a == "sum":
            value = q.agg(f"sum({v})", m.scope)
            n = None if m.type == "count" else q.agg(f"count({v})", m.scope)
        elif a == "mean":
            value = q.agg(f"avg({v})", m.scope)
            n = q.agg(f"count({v})", m.scope)
        elif a == "quantile":
            value = q.agg(f"quantile_cont({v}, {_num_literal(m.quantile)})", m.scope)  # type: ignore[arg-type]
            n = q.agg(f"count({v})", m.scope)
        elif a == "rate":
            num = q.agg("count(*)", (*m.scope, *m.numerator))
            den = q.agg("count(*)", m.scope)
            value = f"cast({num} as double) / nullif({den}, 0)"
            n = q.agg("count(*)", m.scope)
            k = q.agg("count(*)", (*m.scope, *m.numerator))
        elif a == "ratio_of_sums":
            num = q.agg(f"sum(f.{_ident(m.numerator_field or '')})", m.scope)
            den = q.agg(f"sum(f.{_ident(m.denominator_field or '')})", m.scope)
            value = f"cast({num} as double) / nullif({den}, 0)"
            n = q.agg("count(*)", m.scope)
            if m.numerator_is_count:
                k = q.agg(f"sum(f.{_ident(m.numerator_field or '')})", m.scope)
        else:  # pragma: no cover - registry restricts aggregations
            raise ValueError(a)
        if m.sample_size.startswith("sum:"):
            n = q.agg(f"sum(f.{_ident(m.sample_size[4:])})", m.scope)
        if n is None:  # counts: the sample size is the count itself
            n = q.agg("count(*)", m.scope) if a == "count" else value
        return value, n, k

    def _compile(self, vr: ValidatedRequest, *, dimensions: list[Dimension] | None = None,
                 with_order: bool = True) -> CompiledQuery:
        dims = vr.dimensions if dimensions is None else dimensions
        src = vr.source
        q = _Sql()
        joins: list[str] = []
        select: list[str] = []
        dim_exprs: dict[str, tuple[str, str, str]] = {}

        # Dimensions used for grouping or filtering, in a fixed order (params follow text order).
        used = list(dims) + [d for d, _ in vr.filters if d not in dims]
        for i, d in enumerate(used):
            dim_exprs[d.key] = self._dimension_sql(i, d, src, q, joins)
        join_params = q.params
        q.params = []

        for i, d in enumerate(dims):
            val, label, order = dim_exprs[d.key]
            select += [f"{val} as d{i}_value", f"{label} as d{i}_label", f"{order} as d{i}_order"]
        for i, m in enumerate(vr.metrics):
            value, n, k = self._metric_sql(m, q)
            select += [f"{value} as m{i}_value", f"{n} as m{i}_n"]
            if k:
                select.append(f"{k} as m{i}_k")
        qms = vr.quality_metrics if all(d.quality_context for d in dims) else []
        for i, m in enumerate(qms):
            value, n, k = self._metric_sql(m, q)
            select += [f"{value} as q{i}_value", f"{n} as q{i}_n"]
            if k:
                select.append(f"{k} as q{i}_k")
        select_params = q.params
        q.params = []

        where: list[str] = []
        if src.parameter:
            where.append(f"f.{_ident(src.parameter.column)} = ?")
            q.params.append(vr.param_value)
        for d, values in vr.filters:
            val, _label, _order = dim_exprs[d.key]
            where.append(f"{val} in ({', '.join('?' for _ in values)})")
            q.params += values
        if any(d.eligible_only for d in dims):
            where.append("f.is_tat_eligible is true")
        where_params = q.params

        sql = [f"select {', '.join(select)}", f"from {_relation(src.relation)} f", *joins]
        if where:
            sql.append("where " + " and ".join(where))
        params = select_params + join_params + where_params
        limit = vr.request.limit or self.limits["max_limit"]
        if dims:
            sql.append("group by all")
            if with_order:
                order: list[str] = []
                ob = vr.request.order_by
                if ob and ob.by in vr.request.metrics:
                    i = vr.request.metrics.index(ob.by)
                    m = vr.metrics[i]
                    if vr.request.audience == "public" and m.disclosure == "patient_derived":
                        # A withheld cell must not reveal its rank: public rows that will be
                        # suppressed or withheld sort after every displayed row.
                        floor = int(max(self.min_cell, m.min_n_display))
                        hidden = f"(m{i}_n > 0 and m{i}_n < {floor})"
                        if m.aggregation == "rate" or m.numerator_is_count:
                            hidden += f" or (m{i}_k > 0 and m{i}_k < {int(self.min_cell)})"
                        order.append(f"case when {hidden} then 1 else 0 end")
                    order.append(f"m{i}_value {ob.direction} nulls last")
                elif ob:
                    j = [d.key for d in dims].index(ob.by)
                    order.append(f"d{j}_order {ob.direction} nulls last")
                order += [f"d{i}_order nulls last, d{i}_value nulls last" for i in range(len(dims))]
                sql.append("order by " + ", ".join(order))
            sql.append("limit ?")
            params.append(limit + 1)
        return CompiledQuery(sql="\n".join(sql), params=params, dimensions=list(dims),
                             metrics=vr.metrics, quality_metrics=qms, limit=limit)

    def _execute(self, cq: CompiledQuery) -> list[dict[str, Any]]:
        return self._fetch(cq.sql, cq.params)

    # ------------------------------------------------------------------ presentation
    def _display(self, m: Metric, value: Any) -> str:
        if m.unit == "minutes":
            return f"{value:,.1f} min"
        if m.unit == "share":
            return f"{value * 100:.1f}%"
        return f"{int(value):,}"

    def _cell(self, m: Metric, value: Any, n: Any, k: Any, audience: str) -> dict[str, Any]:
        value, n, k = to_json_value(value), to_json_value(n), to_json_value(k)
        n = int(n) if n is not None else 0
        cell: dict[str, Any] = {"value": value, "n": n, "status": "ok"}
        if value is None:
            cell["status"] = "no_data"
        elif m.min_n_display and n < m.min_n_display:
            cell["status"] = "below_display_min_n"
        if audience == "public" and m.disclosure == "patient_derived":
            small = 0 < n < self.min_cell or (k is not None and 0 < int(k) < self.min_cell)
            if small:
                return {"value": None, "n": None, "status": "suppressed_small_cell",
                        "display": self.suppressed_display}
            if cell["status"] == "below_display_min_n":
                cell["value"] = None
                cell["status"] = "withheld_below_display_min_n"
        cell["display"] = self._display(m, cell["value"]) if cell["value"] is not None else (
            "-" if cell["status"] in ("no_data", "withheld_below_display_min_n") else "")
        if m.type == "count" and cell["value"] is not None:
            cell["value"] = int(cell["value"])
        return cell

    def _dimension_label(self, d: Dimension, value: Any, label: Any) -> str:
        if value is None:
            return d.null_label
        if d.computed == "duration_bin":
            edges = list(self.registry.duration_bin_edges)
            lo = float(value)
            nxt = [e for e in edges if e > lo]
            fmt = lambda x: f"{x:g}"  # noqa: E731
            return f"{fmt(lo)}-{fmt(nxt[0])} min" if nxt else f"{fmt(lo)}+ min"
        if d.values:
            return dict(d.values).get(str(value), str(value))
        return str(label) if label is not None else str(value)

    def _segment(self, vr: ValidatedRequest, row_dims: dict[str, Any]) -> dict[str, Any]:
        seg: dict[str, Any] = {}
        mapping = self.registry.policy["targets"]["segment_dimensions"]
        for seg_name, dim_key in mapping.items():
            if dim_key in row_dims:
                seg[seg_name] = row_dims[dim_key]
            else:
                for d, values in vr.filters:
                    if d.key == dim_key and len(values) == 1:
                        seg[seg_name] = values[0]
        return seg

    def _format_row(self, vr: ValidatedRequest, cq: CompiledQuery, raw: dict[str, Any]) -> dict[str, Any]:
        aud = vr.request.audience
        dims = {}
        for i, d in enumerate(cq.dimensions):
            value = to_json_value(raw[f"d{i}_value"])
            if d.computed == "duration_bin" and value is not None:
                value = int(value) if float(value).is_integer() else value
            dims[d.key] = {"value": value, "label": self._dimension_label(d, value, raw[f"d{i}_label"])}
        values = {m.key: self._cell(m, raw[f"m{i}_value"], raw[f"m{i}_n"], raw.get(f"m{i}_k"), aud)
                  for i, m in enumerate(cq.metrics)}
        row: dict[str, Any] = {"dimensions": dims, "values": values}
        if cq.quality_metrics:
            row["quality"] = {
                m.key: self._cell(m, raw[f"q{i}_value"], raw[f"q{i}_n"], raw.get(f"q{i}_k"), aud)
                for i, m in enumerate(cq.quality_metrics)}
        if vr.request.compare_to_target:
            defn_targets = [t for t in self.targets() if t.tat_definition_code == vr.param_value]
            target = resolve_target(defn_targets, self._segment(vr, {k: v["value"] for k, v in dims.items()}))
            labels = self.registry.policy["targets"]["status_labels"]
            row["target"] = {m.key: evaluate(values[m.key]["value"], target, labels)
                             for m in cq.metrics if m.target_comparable}
        return row

    # ------------------------------------------------------------------ public API
    def query(self, request: dict[str, Any] | QueryRequest) -> dict[str, Any]:
        """Run one governed request and return the structured result (contract §Result)."""
        vr = self.validate(request)
        tier = self.data_tier()
        if vr.request.audience == "public" and not tier["public_export_allowed"]:
            raise AnalyticsError("not_public", f"Results of tier {tier['code']} are never served publicly.")
        cq = self._compile(vr)
        raw_rows = self._execute(cq)
        truncated = len(raw_rows) > cq.limit
        rows = [self._format_row(vr, cq, r) for r in raw_rows[: cq.limit]]

        totals = None
        if not cq.dimensions:
            totals = rows[0] if rows else None
        elif not any(m.requires_dimension for m in vr.metrics):
            tq = self._compile(vr, dimensions=[], with_order=False)
            totals = self._format_row(vr, tq, self._execute(tq)[0])

        return {
            "query_id": self._query_id(vr.request, tier["code"]),
            "request": vr.request.to_dict(),
            "metrics": [self.metric_metadata(m) for m in vr.metrics],
            "definition": self._definition(vr),
            "dimensions": [{"key": d.key, "label": d.label} for d in cq.dimensions],
            "filters_applied": [
                {"dimension": d.key, "label": d.label,
                 "values": [{"value": to_json_value(v),
                             "label": self.allowed_values(d, vr.source)[str(v)][1]} for v in values]}
                for d, values in vr.filters],
            "sample_size": ({m.key: {"n": totals["values"][m.key]["n"],
                                     "display": self._n_display(totals["values"][m.key])}
                             for m in vr.metrics} if totals else None),
            "rows": rows,
            "totals": totals,
            "truncated": truncated,
            "target": self._target_block(vr),
            "data_tier": {k: tier[k] for k in ("code", "label", "scope_note")},
            "limitations": self._limitations(vr, tier),
            "quality_context": self._quality_context(vr),
            "interpretation": {
                "metric_types": {t: self.registry.interpretation[t]
                                 for t in sorted({m.type for m in vr.metrics})},
                "allowed": INTERPRETATION_ALLOWED,
                "not_allowed": INTERPRETATION_NOT_ALLOWED,
            },
            "audience": vr.request.audience,
            "generated_from": self.generated_from(),
        }

    def _n_display(self, cell: dict[str, Any]) -> str:
        if cell["status"] == "suppressed_small_cell":
            return self.suppressed_display
        return f"{cell['n']:,}" if cell["n"] is not None else "-"

    def _query_id(self, req: QueryRequest, tier: str) -> str:
        basis = json.dumps({"request": req.canonical_json(), "tier": tier,
                            "run": self.generated_from().get("dbt_invocation_id")}, sort_keys=True)
        return "q_" + hashlib.sha256(basis.encode()).hexdigest()[:16]

    def metric_metadata(self, m: Metric) -> dict[str, Any]:
        return {
            "key": m.key, "display_name": m.display_name, "type": m.type, "unit": m.unit,
            "description": m.description, "aggregation": m.aggregation,
            "quantile": m.quantile, "source": m.source, "exclusions": m.exclusions,
            "min_n_display": m.min_n_display, "disclosure": m.disclosure,
            "target_comparable": m.target_comparable,
        }

    def _definition(self, vr: ValidatedRequest) -> dict[str, Any] | None:
        if not vr.param_info:
            return None
        return {"kind": vr.source.parameter.name if vr.source.parameter else None,
                **{k: to_json_value(v) for k, v in vr.param_info.items()}}

    def _target_block(self, vr: ValidatedRequest) -> dict[str, Any] | None:
        if not vr.request.compare_to_target:
            return None
        labels = self.registry.policy["targets"]["target_type_labels"]
        ts = [t.to_dict(labels) for t in self.targets() if t.tat_definition_code == vr.param_value]
        return {"targets": ts, "rule": "within <= threshold x approaching band; approaching <= threshold; "
                                       "else outside (seed_tat_targets.amber_from_pct_of_threshold)",
                "note": None if ts else "No target is defined for this TAT definition."}

    def _limitations(self, vr: ValidatedRequest, tier: dict[str, Any]) -> list[dict[str, str]]:
        out: list[dict[str, str]] = [{"source": "data_tier", "text": tier["scope_note"]}]
        if vr.param_info and vr.param_info.get("known_limitation"):
            out.append({"source": f"definition:{vr.param_value}", "text": vr.param_info["known_limitation"]})
        for m in vr.metrics:
            out += [{"source": f"metric:{m.key}", "text": t} for t in m.limitations]
        for d in {d.key: d for d in [*vr.dimensions, *(f for f, _ in vr.filters)]}.values():
            out += [{"source": f"dimension:{d.key}", "text": t} for t in d.limitations]
        if vr.request.audience == "public":
            out += [{"source": "disclosure", "text": " ".join(t.split())}
                    for t in self.registry.policy["disclosure"].get("limitations", [])]
        unique: dict[tuple[str, str], dict[str, str]] = {}
        for x in out:
            unique.setdefault((x["source"], x["text"]), x)
        return list(unique.values())

    def _quality_context(self, vr: ValidatedRequest) -> dict[str, Any]:
        """Eligible / excluded / flags for the same definition and filters, from registry metrics."""
        src = vr.source
        if not src.quality_metrics:
            return {"available": False,
                    "note": "Eligibility and exclusion context applies to TAT metrics only."}
        reg = self.registry
        sub = replace(vr, dimensions=[], quality_metrics=[],
                      metrics=[reg.metrics[k] for k in src.quality_metrics],
                      request=replace(vr.request, compare_to_target=False, order_by=None, limit=None))
        oq = self._compile(sub)
        overall = self._format_row(sub, oq, self._execute(oq)[0])["values"]

        reasons_dim = reg.dimensions["exclusion_reason"]
        rv = replace(sub, metrics=[reg.metrics["tat_excluded_volume"]], dimensions=[reasons_dim])
        rq = self._compile(rv, with_order=False)
        reasons = []
        for r in self._execute(rq):
            if r["d0_value"] is None:
                continue
            cell = self._cell(reg.metrics["tat_excluded_volume"], r["m0_value"], r["m0_n"], None,
                              vr.request.audience)
            if cell["value"] == 0:
                continue
            reasons.append({"reason": r["d0_value"], "label": r["d0_label"], **cell})

        flags = []
        dq_scope = reg.dimensions["dq_scope"]
        dq_src = reg.sources["ops_data_quality_flags"]
        if vr.param_value in self.allowed_values(dq_scope, dq_src):
            fv = ValidatedRequest(
                request=replace(vr.request, metrics=("dq_flagged_rows", "dq_base_rows"), tat_definition=None,
                                dimensions=("dq_reason",), filters=(), compare_to_target=False,
                                order_by=None, limit=None),
                source=dq_src, metrics=[reg.metrics["dq_flagged_rows"], reg.metrics["dq_base_rows"]],
                dimensions=[reg.dimensions["dq_reason"]],
                filters=[(dq_scope, [vr.param_value]), (reg.dimensions["dq_reason_kind"], ["quality_flag"])])
            fq = self._compile(fv, with_order=False)
            for r in self._execute(fq):
                row = self._format_row(fv, fq, r)
                flags.append({"reason": row["dimensions"]["dq_reason"]["value"],
                              "flagged": row["values"]["dq_flagged_rows"],
                              "base": row["values"]["dq_base_rows"]})
        return {
            "available": True,
            "population": overall["tat_population_volume"],
            "eligible": overall["tat_eligible_volume"],
            "excluded": overall["tat_excluded_volume"],
            "exclusion_rate": overall["tat_exclusion_rate"],
            "flagged_eligible": overall["tat_flagged_volume"],
            "exclusion_reasons": reasons,
            "quality_flags": flags,
            "scope_note": ("Population, eligible, excluded and reasons use this request's definition "
                           "and filters. quality_flags are whole-definition counts (not filtered). "
                           "quality_flags lists kept flags only; flagged rows stay in every statistic."),
        }


def describe_sql(cq: CompiledQuery) -> str:
    """Readable SQL for developer inspection (never executed from this form)."""
    return re.sub(r"\s+\n", "\n", cq.sql)
