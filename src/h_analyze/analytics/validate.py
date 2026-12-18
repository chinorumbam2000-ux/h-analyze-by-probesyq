"""Registry checks that need a built warehouse (`h-analyze metrics validate --target ...`)."""

from __future__ import annotations

from h_analyze.analytics.engine import AnalyticsEngine
from h_analyze.analytics.products import product_problems


def _columns(engine: AnalyticsEngine, relation: str) -> set[str] | None:
    schema, table = relation.split(".")
    rows = engine.con.execute(
        "select column_name from information_schema.columns where table_schema = ? and table_name = ?",
        [schema, table],
    ).fetchall()
    return {r[0] for r in rows} or None


def warehouse_problems(engine: AnalyticsEngine) -> list[str]:
    reg = engine.registry
    problems: list[str] = []
    cols = {s.key: _columns(engine, s.relation) for s in reg.sources.values()}
    for s in reg.sources.values():
        if cols[s.key] is None:
            problems.append(f"source {s.key}: relation {s.relation} not found")
        elif s.parameter and s.parameter.column not in cols[s.key]:
            problems.append(f"source {s.key}: parameter column {s.parameter.column} not found")
        elif s.entity_key and s.entity_key not in cols[s.key]:
            problems.append(f"source {s.key}: entity_key column {s.entity_key} not found")
    targets_rel = reg.policy["targets"]["source_relation"]
    if _columns(engine, targets_rel) is None:
        problems.append(f"targets relation {targets_rel} not found")
    if problems:
        return ["warehouse is not fully built (run `h-analyze build`): " + p for p in problems]
    for m in reg.metrics.values():
        have = cols.get(m.source)
        if have is None:
            continue
        for c in sorted(m.referenced_columns() - have):
            problems.append(f"metric {m.key}: column {c} not in {reg.sources[m.source].relation}")
    for d in reg.dimensions.values():
        for src, col in d.columns.items():
            have = cols.get(src)
            if have is not None and col not in have:
                problems.append(f"dimension {d.key}: column {col} not in {reg.sources[src].relation}")
        if d.lookup:
            lk_cols = _columns(engine, d.lookup.relation)
            if lk_cols is None:
                problems.append(f"dimension {d.key}: lookup {d.lookup.relation} not found")
            else:
                for c in {d.lookup.join_key, d.lookup.value, d.lookup.label, d.lookup.order} - lk_cols:
                    problems.append(f"dimension {d.key}: lookup column {c} not found")
        if d.values:
            for src, col in d.columns.items():
                if cols.get(src) is None or col not in cols[src]:
                    continue
                rel = reg.sources[src].relation
                found = {str(r[0]) for r in engine.con.execute(
                    f"select distinct {col} from {rel} where {col} is not null").fetchall()}
                undeclared = found - {v for v, _ in d.values}
                if undeclared:
                    problems.append(
                        f"dimension {d.key}: {rel}.{col} has undeclared values {sorted(undeclared)}")
    mapping = reg.policy["targets"]["segment_dimensions"]
    for t in engine.targets():
        if t.segment_dimension != "all" and t.segment_dimension not in mapping:
            problems.append(
                f"target {t.target_code}: segment dimension {t.segment_dimension} has no dimension")
        if t.comparison != "lte":
            problems.append(f"target {t.target_code}: comparator {t.comparison} is not supported")
    if not problems:
        problems += product_problems(engine)
    return problems
