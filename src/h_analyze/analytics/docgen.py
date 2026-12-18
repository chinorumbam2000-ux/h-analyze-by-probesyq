"""Generate the registry-derived sections of the docs (`h-analyze metrics docs`).

The metric catalogue and dimension catalogue in docs/metrics.md and the chart-to-question
matrix in docs/dashboard-requirements.md are written from the registry, between markers.
Calculations are therefore described once (in the YAML) and a test fails if a doc drifts.
"""

from __future__ import annotations

from pathlib import Path

from h_analyze.analytics.registry import Condition, Metric, Registry
from h_analyze.paths import DOCS_DIR

BEGIN = "<!-- BEGIN GENERATED: {name} (h-analyze metrics docs; edit analytics/metrics/*.yml, not this) -->"
END = "<!-- END GENERATED: {name} -->"

TARGET_SECTIONS = {
    "metrics.md": ("metric-catalogue", "dimension-catalogue"),
    "dashboard-requirements.md": ("chart-matrix",),
}


def _cell(text: object) -> str:
    return str(text).replace("|", "\\|").replace("\n", " ")


def _cond(c: Condition) -> str:
    if c.op == "any_true":
        return "(" + " or ".join(f"`{x}`" for x in c.columns) + ")"
    return {
        "is_true": f"`{c.column}`", "is_false": f"not `{c.column}`",
        "is_not_null": f"`{c.column}` is not null", "eq": f"`{c.column}` = `{c.value}`",
        "ne": f"`{c.column}` <> `{c.value}`", "gt": f"`{c.column}` > {c.value}",
    }[c.op]


def _scope(conds: tuple[Condition, ...]) -> str:
    return " and ".join(_cond(c) for c in conds) if conds else "all rows"


def calculation(m: Metric) -> str:
    a = m.aggregation
    scope = _scope(m.scope)
    if a == "count":
        return f"count of rows where {scope}"
    if a == "count_distinct":
        return f"count of distinct `{m.value_field}` where {scope}"
    if a == "sum":
        return f"sum of `{m.value_field}` where {scope}"
    if a == "mean":
        return f"mean of `{m.value_field}` where {scope}"
    if a == "quantile":
        q = float(m.quantile or 0)
        name = "median" if q == 0.5 else f"P{round(q * 100)}"
        return (f"{name} (`quantile_cont`, linear) of `{m.value_field}` over detail rows where {scope}, "
                "computed per requested group at query time")
    if a == "rate":
        return f"rows where {_scope(m.numerator)} / rows where {scope}"
    return f"sum of `{m.numerator_field}` / sum of `{m.denominator_field}` where {scope}"


def metric_catalogue(reg: Registry) -> str:
    lines = []
    for src_key, src in reg.sources.items():
        ms = reg.metrics_for_source(src_key)
        if not ms:
            continue
        param = f"; requires `{src.parameter.name}`" if src.parameter else ""
        lines += [f"#### Source `{src.relation}` ({src.grain}{param})", "",
                  "| Key | Name | Type | Calculation | Unit | Min n | Public |",
                  "|---|---|---|---|---|---|---|"]
        for m in ms:
            public = "yes" if m.public_demo_allowed else "no"
            lines.append(f"| `{m.key}` | {_cell(m.display_name)} | {m.type} | {_cell(calculation(m))} | "
                         f"{m.unit} | {m.min_n_display or '-'} | {public} |")
        lines.append("")
        for m in ms:
            extra = []
            if m.requires_dimension:
                extra.append(f"only grouped by `{m.requires_dimension}`")
            if m.target_comparable:
                extra.append("comparable with targets")
            if m.disclosure == "pipeline_metadata":
                extra.append("pipeline metadata (no small-cell suppression)")
            lines.append(f"- **`{m.key}`**: {m.description} *Excludes:* {m.exclusions} "
                         f"*Limitations:* {' '.join(m.limitations) or 'none'}"
                         + (f" *Notes:* {'; '.join(extra)}." if extra else ""))
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def dimension_catalogue(reg: Registry) -> str:
    lines = ["| Key | Label | Sources | Applies to | Values | Filterable | Limitations |",
             "|---|---|---|---|---|---|---|"]
    for d in reg.dimensions.values():
        applies = []
        if d.workflow_types:
            applies.append("workflow types " + ", ".join(d.workflow_types))
        if d.exclude_populations:
            applies.append("not population " + ", ".join(d.exclude_populations))
        if d.only_tat_definitions:
            applies.append("only " + ", ".join(d.only_tat_definitions))
        if d.lookup:
            values = f"`{d.lookup.relation}`"
        elif d.values:
            values = ", ".join(f"`{v}`" for v, _ in d.values)
        elif d.computed:
            edges = d.bin_edges or reg.duration_bin_edges
            values = "bands: " + ", ".join(f"{e:g}" for e in edges) + "+ min"
        else:
            values = "distinct values of the source column"
        lines.append(f"| `{d.key}` | {_cell(d.label)} | {', '.join(f'`{s}`' for s in d.columns)} | "
                     f"{_cell('; '.join(applies) or 'all listed sources')} | {_cell(values)} | "
                     f"{'yes' if d.filterable else 'no'} | {_cell(' '.join(d.limitations) or '-')} |")
    return "\n".join(lines) + "\n"


def chart_matrix(reg: Registry) -> str:
    lines = ["| Page | Visual | Question | Metric(s) | Dimension(s) | Form | Why this form |",
             "|---|---|---|---|---|---|---|"]
    for p in reg.products:
        for v in p["visuals"]:
            req = v["request"]
            dims = list(req.get("dimensions") or [])
            vary = v.get("vary") or {}
            for name, values in vary.items():
                dims.insert(0, f"{name} ({len(values)} runs)")
            param = req.get("tat_definition") or req.get("pathway")
            metrics = ", ".join(f"`{m}`" for m in req["metrics"])
            if param:
                metrics += f" @ `{param}`"
            lines.append(f"| {_cell(p['title'])} | {_cell(v['title'])} | {_cell(v['question'])} | "
                         f"{metrics} | {_cell(', '.join(dims) or '-')} | {v['visual']} | {_cell(v['why'])} |")
    return "\n".join(lines) + "\n"


GENERATORS = {"metric-catalogue": metric_catalogue, "dimension-catalogue": dimension_catalogue,
              "chart-matrix": chart_matrix}


def render(reg: Registry, docs_dir: Path = DOCS_DIR) -> dict[Path, tuple[str, str]]:
    """{path: (current text, regenerated text)} for every doc with generated sections."""
    out = {}
    for fname, sections in TARGET_SECTIONS.items():
        path = docs_dir / fname
        current = path.read_text(encoding="utf-8")
        text = current
        for name in sections:
            begin, end = BEGIN.format(name=name), END.format(name=name)
            if begin not in text or end not in text:
                raise ValueError(f"{fname}: generated-section markers for {name} are missing")
            head, rest = text.split(begin, 1)
            _, tail = rest.split(end, 1)
            text = f"{head}{begin}\n{GENERATORS[name](reg)}{end}{tail}"
        out[path] = (current, text)
    return out


def stale_docs(reg: Registry, docs_dir: Path = DOCS_DIR) -> list[Path]:
    return [p for p, (cur, new) in render(reg, docs_dir).items() if cur.replace("\r\n", "\n") != new]


def write_docs(reg: Registry, docs_dir: Path = DOCS_DIR) -> list[Path]:
    changed = []
    for path, (cur, new) in render(reg, docs_dir).items():
        if cur.replace("\r\n", "\n") != new:
            path.write_text(new, encoding="utf-8", newline="\n")
            changed.append(path)
    return changed
