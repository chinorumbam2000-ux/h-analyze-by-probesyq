"""Load and validate the governed registry in analytics/metrics/ (ADR-007).

The YAML files are the single source of truth for metric meaning. This module turns them
into frozen dataclasses and checks them statically (no warehouse needed): closed sets of
metric types, aggregations and operators, identifier syntax, cross-references, the
percentile rule (distribution metrics read detail-grain facts only) and the visual shape
rules of the dashboard products. `validate_against_warehouse` adds the checks that need a
built warehouse: relations and columns exist, and every product request is accepted by
the query engine.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

from h_analyze.analytics.errors import RegistryError
from h_analyze.paths import METRICS_DIR

IDENT = re.compile(r"^[a-z_][a-z0-9_]*$")
RELATION = re.compile(r"^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$")

AGGREGATIONS = {"count", "count_distinct", "sum", "mean", "quantile", "rate", "ratio_of_sums"}
DISTRIBUTION_AGGREGATIONS = {"quantile", "mean"}
CONDITION_OPS = {"is_true", "is_false", "eq", "ne", "gt", "is_not_null", "any_true"}
DISCLOSURE_CLASSES = {"patient_derived", "pipeline_metadata"}
# Parameter lookups are fixed queries implemented by the engine; the registry names them.
PARAMETER_LOOKUPS = {"tat_definitions", "pathways"}
COMPUTED_DIMENSIONS = {"duration_bin"}

_METRIC_FIELDS = {
    "key", "display_name", "type", "source", "aggregation", "unit", "description", "exclusions",
    "limitations", "disclosure", "public_demo_allowed", "value_field", "quantile", "scope",
    "numerator", "numerator_field", "denominator_field", "numerator_is_count", "sample_size",
    "min_n_display", "target_comparable", "requires_dimension",
}
_METRIC_REQUIRED = {"key", "display_name", "type", "source", "aggregation", "unit", "description",
                    "exclusions", "limitations", "disclosure", "public_demo_allowed"}
_DIMENSION_FIELDS = {
    "key", "label", "description", "columns", "workflow_types", "exclude_populations",
    "only_tat_definitions", "lookup", "values", "computed", "eligible_only", "filterable", "bin_edges",
    "ordinal", "quality_context", "null_label", "limitations",
}
_VISUAL_FIELDS = {"key", "title", "visual", "question", "why", "note", "request", "vary", "slice",
                  "slice_note"}


# ----------------------------------------------------------------------------- dataclasses
@dataclass(frozen=True)
class Condition:
    op: str
    column: str | None = None
    value: Any = None
    columns: tuple[str, ...] = ()

    def referenced_columns(self) -> tuple[str, ...]:
        return self.columns if self.op == "any_true" else (self.column,)  # type: ignore[return-value]


@dataclass(frozen=True)
class Parameter:
    name: str
    column: str
    lookup: str


@dataclass(frozen=True)
class Source:
    key: str
    relation: str
    grain: str
    detail: bool = False
    parameter: Parameter | None = None
    workflow_type: str | None = None
    quality_metrics: tuple[str, ...] = ()
    # Column naming the workflow entity (ED stay, specimen, result) a detail row belongs to.
    # The public disclosure audit (analytics/disclosure.py) links sources through it.
    entity_key: str | None = None


@dataclass(frozen=True)
class Metric:
    key: str
    display_name: str
    type: str
    source: str
    aggregation: str
    unit: str
    description: str
    exclusions: str
    limitations: tuple[str, ...]
    disclosure: str
    public_demo_allowed: bool
    value_field: str | None = None
    quantile: float | None = None
    scope: tuple[Condition, ...] = ()
    numerator: tuple[Condition, ...] = ()
    numerator_field: str | None = None
    denominator_field: str | None = None
    numerator_is_count: bool = False
    sample_size: str = "rows"
    min_n_display: int = 0
    target_comparable: bool = False
    requires_dimension: str | None = None

    def referenced_columns(self) -> set[str]:
        cols = {c for cond in (*self.scope, *self.numerator) for c in cond.referenced_columns()}
        cols |= {c for c in (self.value_field, self.numerator_field, self.denominator_field) if c}
        if self.sample_size.startswith("sum:"):
            cols.add(self.sample_size[4:])
        return cols


@dataclass(frozen=True)
class Lookup:
    relation: str
    join_key: str
    value: str
    label: str
    order: str


@dataclass(frozen=True)
class Dimension:
    key: str
    label: str
    description: str
    columns: dict[str, str]
    workflow_types: tuple[str, ...] = ()
    exclude_populations: tuple[str, ...] = ()
    only_tat_definitions: tuple[str, ...] = ()
    lookup: Lookup | None = None
    values: tuple[tuple[str, str], ...] = ()
    computed: str | None = None
    eligible_only: bool = False
    filterable: bool = True
    ordinal: bool = False
    quality_context: bool = True
    null_label: str = "Not recorded"
    limitations: tuple[str, ...] = ()
    # Band edges of a computed duration dimension; empty = the registry's duration_bin_edges.
    bin_edges: tuple[float, ...] = ()


@dataclass(frozen=True)
class Registry:
    sources: dict[str, Source]
    metrics: dict[str, Metric]
    dimensions: dict[str, Dimension]
    metric_types: dict[str, tuple[str, ...]]
    interpretation: dict[str, str]
    duration_bin_edges: tuple[float, ...]
    policy: dict[str, Any]
    visual_rules: dict[str, dict[str, Any]]
    products: tuple[dict[str, Any], ...]
    design_tokens: dict[str, Any] = field(default_factory=dict)
    raw: dict[str, Any] = field(repr=False, default_factory=dict)

    def metrics_for_source(self, source: str) -> list[Metric]:
        return [m for m in self.metrics.values() if m.source == source]

    def product(self, key: str) -> dict[str, Any]:
        for p in self.products:
            if p["key"] == key:
                return p
        raise KeyError(key)


# ----------------------------------------------------------------------------- loading
def _read(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as fh:
        data = yaml.safe_load(fh)
    if not isinstance(data, dict):
        raise RegistryError([f"{path.name}: not a YAML mapping"])
    return data


def _conditions(raw: Any, where: str, problems: list[str]) -> tuple[Condition, ...]:
    if raw is None:
        return ()
    if not isinstance(raw, list):
        problems.append(f"{where}: must be a list of conditions")
        return ()
    out = []
    for c in raw:
        if not isinstance(c, dict) or c.get("op") not in CONDITION_OPS:
            problems.append(f"{where}: condition {c!r} has no valid op ({sorted(CONDITION_OPS)})")
            continue
        if c["op"] == "any_true":
            cols = tuple(c.get("columns") or ())
            if not cols:
                problems.append(f"{where}: any_true needs columns")
            out.append(Condition(op="any_true", columns=cols))
        else:
            if not c.get("column"):
                problems.append(f"{where}: condition {c!r} needs a column")
            if c["op"] in {"eq", "ne", "gt"} and "value" not in c:
                problems.append(f"{where}: condition {c!r} needs a value")
            if "value" in c and not isinstance(c["value"], (str, int, float)):
                problems.append(f"{where}: condition value must be a string or number")
            out.append(Condition(op=c["op"], column=c.get("column"), value=c.get("value")))
    return tuple(out)


def _tuple(x: Any) -> tuple:
    if x is None:
        return ()
    return tuple(x) if isinstance(x, list) else (x,)


def load_registry(metrics_dir: Path = METRICS_DIR) -> Registry:
    """Load and statically validate the registry. Raises RegistryError listing every problem."""
    problems: list[str] = []
    m_raw = _read(metrics_dir / "metrics.yml")
    d_raw = _read(metrics_dir / "dimensions.yml")
    p_raw = _read(metrics_dir / "products.yml")
    policy = _read(metrics_dir / "policy.yml")

    sources: dict[str, Source] = {}
    for key, s in (m_raw.get("sources") or {}).items():
        param = s.get("parameter")
        sources[key] = Source(
            key=key, relation=s.get("relation", ""), grain=s.get("grain", ""),
            detail=bool(s.get("detail", False)),
            parameter=Parameter(**param) if param else None,
            workflow_type=s.get("workflow_type"),
            quality_metrics=_tuple(s.get("quality_metrics")),
            entity_key=s.get("entity_key"),
        )

    metric_types = {k: tuple(v.get("aggregations", ())) for k, v in (m_raw.get("metric_types") or {}).items()}

    metrics: dict[str, Metric] = {}
    for i, m in enumerate(m_raw.get("metrics") or []):
        key = m.get("key", f"<metric #{i}>")
        unknown = set(m) - _METRIC_FIELDS
        missing = _METRIC_REQUIRED - set(m)
        if unknown:
            problems.append(f"metric {key}: unknown fields {sorted(unknown)}")
        if missing:
            problems.append(f"metric {key}: missing fields {sorted(missing)}")
            continue
        if key in metrics:
            problems.append(f"metric {key}: duplicate key")
            continue
        where = f"metric {key}"
        metrics[key] = Metric(
            key=key, display_name=m["display_name"], type=m["type"], source=m["source"],
            aggregation=m["aggregation"], unit=m["unit"], description=m["description"],
            exclusions=m["exclusions"], limitations=_tuple(m["limitations"]),
            disclosure=m["disclosure"], public_demo_allowed=bool(m["public_demo_allowed"]),
            value_field=m.get("value_field"), quantile=m.get("quantile"),
            scope=_conditions(m.get("scope"), f"{where} scope", problems),
            numerator=_conditions(m.get("numerator"), f"{where} numerator", problems),
            numerator_field=m.get("numerator_field"), denominator_field=m.get("denominator_field"),
            numerator_is_count=bool(m.get("numerator_is_count", False)),
            sample_size=m.get("sample_size", "rows"), min_n_display=int(m.get("min_n_display", 0)),
            target_comparable=bool(m.get("target_comparable", False)),
            requires_dimension=m.get("requires_dimension"),
        )

    dimensions: dict[str, Dimension] = {}
    for i, d in enumerate(d_raw.get("dimensions") or []):
        key = d.get("key", f"<dimension #{i}>")
        unknown = set(d) - _DIMENSION_FIELDS
        if unknown:
            problems.append(f"dimension {key}: unknown fields {sorted(unknown)}")
        if key in dimensions:
            problems.append(f"dimension {key}: duplicate key")
            continue
        lk = d.get("lookup")
        values = tuple((str(v["value"]), str(v["label"])) for v in (d.get("values") or []))
        dimensions[key] = Dimension(
            key=key, label=d.get("label", ""), description=d.get("description", ""),
            columns=dict(d.get("columns") or {}),
            workflow_types=_tuple(d.get("workflow_types")),
            exclude_populations=_tuple(d.get("exclude_populations")),
            only_tat_definitions=_tuple(d.get("only_tat_definitions")),
            lookup=Lookup(**lk) if lk else None, values=values, computed=d.get("computed"),
            eligible_only=bool(d.get("eligible_only", False)),
            filterable=bool(d.get("filterable", True)), ordinal=bool(d.get("ordinal", False)),
            quality_context=bool(d.get("quality_context", True)),
            null_label=d.get("null_label", "Not recorded"), limitations=_tuple(d.get("limitations")),
            bin_edges=tuple(d.get("bin_edges") or ()),
        )

    products = tuple(p_raw.get("products") or [])
    reg = Registry(
        sources=sources, metrics=metrics, dimensions=dimensions, metric_types=metric_types,
        interpretation=dict(m_raw.get("interpretation") or {}),
        duration_bin_edges=tuple(d_raw.get("duration_bin_edges") or ()),
        policy=policy, visual_rules=dict(p_raw.get("visual_rules") or {}), products=products,
        design_tokens=dict(p_raw.get("design_tokens") or {}),
        raw={"metrics": m_raw, "dimensions": d_raw, "products": p_raw},
    )
    problems += static_problems(reg)
    if problems:
        raise RegistryError(problems)
    return reg


@lru_cache(maxsize=1)
def default_registry() -> Registry:
    return load_registry()


# ----------------------------------------------------------------------------- static checks
def _is_calendar_name(name: str, terms: set[str]) -> bool:
    return name.lower() in terms


def static_problems(reg: Registry) -> list[str]:
    """Every problem detectable without a warehouse."""
    p: list[str] = []
    calendar_terms = set(reg.policy.get("calendar", {}).get("forbidden_terms", []))

    for t, aggs in reg.metric_types.items():
        bad = set(aggs) - AGGREGATIONS
        if bad:
            p.append(f"metric type {t}: unsupported aggregations {sorted(bad)}")
    for k in reg.interpretation:
        if k not in reg.metric_types:
            p.append(f"interpretation for unknown metric type {k}")
    for t in reg.metric_types:
        if t not in reg.interpretation:
            p.append(f"metric type {t} has no interpretation text")

    for s in reg.sources.values():
        if not RELATION.match(s.relation):
            p.append(f"source {s.key}: relation {s.relation!r} is not schema.table")
        if s.parameter:
            if not IDENT.match(s.parameter.column):
                p.append(f"source {s.key}: bad parameter column")
            if s.parameter.lookup not in PARAMETER_LOOKUPS:
                p.append(f"source {s.key}: unknown parameter lookup {s.parameter.lookup}")
            if s.parameter.name not in {"tat_definition", "pathway"}:
                p.append(f"source {s.key}: parameter name must be tat_definition or pathway")
        if s.detail and not (s.entity_key and IDENT.match(s.entity_key)):
            p.append(f"source {s.key}: a detail source needs an entity_key column (disclosure audit)")
        if s.entity_key and not (s.parameter or s.workflow_type):
            p.append(f"source {s.key}: entity_key needs a workflow_type or a parameter that gives one")
        for q in s.quality_metrics:
            if q not in reg.metrics or reg.metrics[q].source != s.key:
                p.append(f"source {s.key}: quality metric {q} is not a metric of this source")

    for m in reg.metrics.values():
        w = f"metric {m.key}"
        if not IDENT.match(m.key):
            p.append(f"{w}: key is not snake_case")
        if m.source not in reg.sources:
            p.append(f"{w}: unknown source {m.source}")
            continue
        src = reg.sources[m.source]
        if m.type not in reg.metric_types:
            p.append(f"{w}: unsupported type {m.type}")
        elif m.aggregation not in reg.metric_types[m.type]:
            p.append(f"{w}: aggregation {m.aggregation} not allowed for type {m.type}")
        if m.aggregation not in AGGREGATIONS:
            p.append(f"{w}: unsupported aggregation {m.aggregation}")
        if m.aggregation in {"count_distinct", "sum", "mean", "quantile"} and not m.value_field:
            p.append(f"{w}: {m.aggregation} needs value_field")
        if m.aggregation == "quantile":
            if not isinstance(m.quantile, (int, float)) or not 0 < float(m.quantile) < 1:
                p.append(f"{w}: quantile must be a number strictly between 0 and 1")
        elif m.quantile is not None:
            p.append(f"{w}: quantile given for a non-quantile aggregation")
        if m.aggregation == "rate" and not m.numerator:
            p.append(f"{w}: rate needs a numerator condition")
        if m.aggregation == "ratio_of_sums" and not (m.numerator_field and m.denominator_field):
            p.append(f"{w}: ratio_of_sums needs numerator_field and denominator_field")
        # The percentile rule: distribution statistics read detail rows only, at query time.
        if m.aggregation in DISTRIBUTION_AGGREGATIONS and not src.detail:
            p.append(f"{w}: {m.aggregation} on non-detail source {m.source} (percentile rule)")
        for col in m.referenced_columns():
            if not col or not IDENT.match(col):
                p.append(f"{w}: column {col!r} is not a valid identifier")
            elif re.search(r"(median|p\d\d|percentile|quantile)", col):
                p.append(f"{w}: reads a pre-aggregated statistic column {col} (percentile rule)")
        if m.sample_size != "rows" and not m.sample_size.startswith("sum:"):
            p.append(f"{w}: sample_size must be rows or sum:<column>")
        if m.disclosure not in DISCLOSURE_CLASSES:
            p.append(f"{w}: disclosure must be one of {sorted(DISCLOSURE_CLASSES)}")
        if m.target_comparable and (m.source != "fct_turnaround_times" or m.unit != "minutes"):
            p.append(f"{w}: only TAT minute statistics can be target_comparable")
        if m.requires_dimension:
            d = reg.dimensions.get(m.requires_dimension)
            if not d or m.source not in d.columns:
                p.append(f"{w}: requires_dimension {m.requires_dimension} is not a dimension of its source")
        if m.unit not in {"minutes", "share", "workflows", "stays", "specimens", "results", "rows", "tests"}:
            p.append(f"{w}: unknown unit {m.unit}")
        if not m.limitations and m.disclosure == "patient_derived":
            p.append(f"{w}: patient-derived metrics must state at least one limitation")

    for d in reg.dimensions.values():
        w = f"dimension {d.key}"
        if not IDENT.match(d.key):
            p.append(f"{w}: key is not snake_case")
        if _is_calendar_name(d.key, calendar_terms):
            p.append(f"{w}: calendar dimensions are not allowed (shifted dates)")
        if not d.columns:
            p.append(f"{w}: declares no source columns")
        for src, col in d.columns.items():
            if src not in reg.sources:
                p.append(f"{w}: unknown source {src}")
            if not IDENT.match(str(col)):
                p.append(f"{w}: column {col!r} is not a valid identifier")
        if d.lookup:
            if not RELATION.match(d.lookup.relation):
                p.append(f"{w}: lookup relation is not schema.table")
            for c in (d.lookup.join_key, d.lookup.value, d.lookup.label, d.lookup.order):
                if not IDENT.match(c):
                    p.append(f"{w}: lookup column {c!r} is not a valid identifier")
        if d.lookup and d.values:
            p.append(f"{w}: give a lookup or a values list, not both")
        vals = [v for v, _ in d.values]
        if len(vals) != len(set(vals)):
            p.append(f"{w}: duplicate values")
        if d.computed and d.computed not in COMPUTED_DIMENSIONS:
            p.append(f"{w}: unknown computed dimension {d.computed}")
        if d.computed and d.filterable:
            p.append(f"{w}: computed dimensions are not filterable")
        if d.eligible_only and set(d.columns) != {"fct_turnaround_times"}:
            p.append(f"{w}: eligible_only applies to fct_turnaround_times only")
        if d.bin_edges and (not d.computed or any(not isinstance(e, (int, float)) or isinstance(e, bool)
                                                  for e in d.bin_edges)
                            or list(d.bin_edges) != sorted(set(d.bin_edges)) or d.bin_edges[0] != 0):
            p.append(f"{w}: bin_edges must be strictly increasing numbers from 0, on a computed dimension")

    edges = reg.duration_bin_edges
    if not edges or any(not isinstance(e, (int, float)) or isinstance(e, bool) for e in edges) \
            or list(edges) != sorted(set(edges)) or edges[0] != 0:
        p.append("duration_bin_edges must be strictly increasing numbers starting at 0")

    for term in ("public_min_cell_size",):
        if not isinstance(reg.policy.get("disclosure", {}).get(term), int):
            p.append(f"policy.disclosure.{term} must be an integer")
    for tier, spec in reg.policy.get("data_tiers", {}).items():
        if "label" not in spec or "public_export_allowed" not in spec:
            p.append(f"policy tier {tier}: needs label and public_export_allowed")

    statuses = set(reg.design_tokens.get("status") or {})
    status_dim = reg.dimensions.get("target_status")
    needed = {v for v, _ in status_dim.values} if status_dim else set()
    if needed - statuses:
        p.append(f"design_tokens.status lacks {sorted(needed - statuses)}")
    p += _product_problems(reg)
    return p


def _product_problems(reg: Registry) -> list[str]:
    p: list[str] = []
    seen_products: set[str] = set()
    for prod in reg.products:
        pk = prod.get("key")
        if pk in seen_products:
            p.append(f"product {pk}: duplicate key")
        seen_products.add(pk)
        for f in prod.get("filters") or []:
            d = reg.dimensions.get(f)
            if d is None:
                p.append(f"product {pk}: unknown page filter {f}")
            elif not d.filterable:
                p.append(f"product {pk}: page filter {f} is not filterable")
        seen_visuals: set[str] = set()
        for v in prod.get("visuals") or []:
            w = f"product {pk} visual {v.get('key')}"
            unknown = set(v) - _VISUAL_FIELDS
            if unknown:
                p.append(f"{w}: unknown fields {sorted(unknown)}")
            if v.get("key") in seen_visuals:
                p.append(f"{w}: duplicate visual key")
            seen_visuals.add(v.get("key"))
            for f in ("title", "visual", "question", "why", "request"):
                if not v.get(f):
                    p.append(f"{w}: missing {f}")
            rule = reg.visual_rules.get(v.get("visual"))
            if rule is None:
                p.append(f"{w}: unknown visual form {v.get('visual')}")
                continue
            req = v.get("request") or {}
            metrics = req.get("metrics") or []
            dims = req.get("dimensions") or []
            unknown_m = [m for m in metrics if m not in reg.metrics]
            unknown_d = [d for d in dims if d not in reg.dimensions]
            if unknown_m:
                p.append(f"{w}: unknown metrics {unknown_m}")
            if unknown_d:
                p.append(f"{w}: unknown dimensions {unknown_d}")
            if unknown_m or unknown_d:
                continue
            lo, hi = rule.get("dimensions", [0, 2])
            # vary stacks one run per definition: the definition is an extra leading dimension,
            # except for KPI cards, which show one card per run.
            n_dims = len(dims) + (1 if v.get("vary") and v["visual"] != "kpi" else 0)
            if not lo <= n_dims <= hi:
                p.append(f"{w}: {v['visual']} needs {lo}-{hi} dimensions, got {n_dims}")
            types = rule.get("metric_types")
            if types and any(reg.metrics[m].type not in types for m in metrics):
                p.append(f"{w}: {v['visual']} only shows metric types {types}")
            if "max_metrics" in rule and len(metrics) > rule["max_metrics"]:
                p.append(f"{w}: {v['visual']} shows at most {rule['max_metrics']} metric(s)")
            if "min_metrics" in rule and len(metrics) < rule["min_metrics"]:
                p.append(f"{w}: {v['visual']} needs at least {rule['min_metrics']} metrics")
            if rule.get("required_dimension") and rule["required_dimension"] not in dims:
                p.append(f"{w}: {v['visual']} must be grouped by {rule['required_dimension']}")
            if rule.get("required_computed") and not any(
                    reg.dimensions[d].computed == rule["required_computed"] for d in dims):
                p.append(f"{w}: {v['visual']} must be grouped by a {rule['required_computed']} dimension")
            missing_req = set(rule.get("required_metrics") or []) - set(metrics)
            if missing_req:
                p.append(f"{w}: {v['visual']} needs metrics {sorted(missing_req)}")
            if rule.get("note_required") and not v.get("note"):
                p.append(f"{w}: {v['visual']} needs an interpretation note")
            if rule.get("closed_values"):
                for d in dims:
                    n_vals = len(reg.dimensions[d].values)
                    if not n_vals or n_vals > rule.get("max_categories", 5):
                        p.append(f"{w}: {v['visual']} needs a dimension with at most "
                                 f"{rule.get('max_categories', 5)} closed values ({d})")
            vary = v.get("vary") or {}
            if len(vary) > 1:
                p.append(f"{w}: vary takes one parameter")
            sources = {reg.metrics[m].source for m in metrics if reg.metrics[m].source in reg.sources}
            if len({reg.metrics[m].source for m in metrics}) > 1:
                p.append(f"{w}: metrics of one visual must share a source")
            for name in vary:
                params = {reg.sources[s].parameter.name for s in sources if reg.sources[s].parameter}
                if name not in params:
                    p.append(f"{w}: vary parameter {name} is not the source parameter")
                if name in req:
                    p.append(f"{w}: {name} given both in vary and request")
    return p
