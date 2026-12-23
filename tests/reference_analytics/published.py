"""Verify the published governed engine against the reference implementation (ADR-012).

The engine (src/h_analyze/analytics/engine.py) answers governed requests. Independently, this
module reads the eligible OBSERVATIONS (plain column reads, no aggregation in SQL), resolves
targets from the target seed file, and recomputes every statistic with oracle.py. Any
difference beyond the contract tolerance is a failure.
"""

from __future__ import annotations

import csv
from collections import defaultdict
from pathlib import Path
from typing import Any

from . import oracle as o

ROOT = Path(__file__).resolve().parents[2]
TARGET_SEED = ROOT / "analytics" / "dbt" / "seeds" / "seed_tat_targets.csv"

# Dimensions whose governed value is the fact column itself (lookup value == join key).
DIMENSIONS = {
    "acuity": "acuity_key",
    "arrival_mode": "arrival_mode_key",
    "disposition": "disposition_key",
    "lab_priority": "lab_priority_key",
    "lab_category": "lab_category",
    "care_unit": "care_unit_key",
    "hour_of_day": "start_hour_of_day",
}
SEGMENT_COLUMNS = {"lab_priority": "lab_priority_key", "acuity": "acuity_key"}
TAT_METRICS = {
    # metric key -> (family, reference function over (eligible values, population rows))
    "tat_median_minutes": ("quantile", lambda xs: o.quantile(xs, 0.5)),
    "tat_p90_minutes": ("quantile", lambda xs: o.quantile(xs, 0.9)),
    "tat_p10_minutes": ("quantile", lambda xs: o.quantile(xs, 0.1)),
    "tat_p25_minutes": ("quantile", lambda xs: o.quantile(xs, 0.25)),
    "tat_p75_minutes": ("quantile", lambda xs: o.quantile(xs, 0.75)),
    "tat_mean_minutes": ("mean", o.mean),
    "tat_total_minutes": ("total", lambda xs: o.total(xs) if xs else None),
}
COUNT_METRICS = ["tat_population_volume", "tat_eligible_volume", "tat_excluded_volume", "tat_exclusion_rate"]
FAMILIES = ["count", "quantile", "mean", "total", "rate", "target_status", "stage"]


def load_targets() -> list[dict[str, Any]]:
    with TARGET_SEED.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        r["threshold_minutes"] = float(r["threshold_minutes"])
        r["amber_from_pct_of_threshold"] = float(r["amber_from_pct_of_threshold"])
    return rows


def resolve(targets: list[dict], definition: str, segment: dict[str, Any]) -> dict | None:
    """Segment-specific target if the row is restricted to its segment value, else definition-wide."""
    mine = [t for t in targets if t["tat_definition_code"] == definition]
    for t in mine:
        if t["segment_dimension"] != "all" and str(segment.get(t["segment_dimension"])) == t["segment_value"]:
            return t
    return next((t for t in mine if t["segment_dimension"] == "all"), None)


class Verification:
    def __init__(self) -> None:
        self.comparisons = 0
        self.failures: list[str] = []
        self.max_diff: dict[str, float] = {f: 0.0 for f in FAMILIES}
        self.requests = 0

    def num(self, family: str, label: str, got: Any, want: Any) -> None:
        self.comparisons += 1
        if got is None or want is None:
            if got is not None or want is not None:
                self.failures.append(f"{label}: engine {got!r} vs reference {want!r}")
            return
        diff = abs(float(got) - float(want))
        self.max_diff[family] = max(self.max_diff[family], diff)
        if family == "count":
            if got != want:
                self.failures.append(f"{label}: engine {got} vs reference {want}")
        elif not o.close(float(got), float(want)):
            self.failures.append(f"{label}: engine {got} vs reference {want} (diff {diff:.3g})")

    def same(self, family: str, label: str, got: Any, want: Any) -> None:
        self.comparisons += 1
        if got != want:
            self.failures.append(f"{label}: engine {got!r} vs reference {want!r}")

    def summary(self) -> dict[str, Any]:
        return {
            "requests": self.requests,
            "comparisons": self.comparisons,
            "failures": len(self.failures),
            "failure_details": self.failures[:25],
            "max_abs_difference": self.max_diff,
        }


def _observations(con, definition: str) -> list[dict[str, Any]]:
    cols = ", ".join(sorted(set(DIMENSIONS.values()) | set(SEGMENT_COLUMNS.values())))
    cur = con.execute(
        f"select tat_minutes, is_tat_eligible, {cols} from main_core.fct_turnaround_times "
        "where tat_definition_code = ?",
        [definition],
    )
    names = [d[0] for d in cur.description]
    return [dict(zip(names, r, strict=True)) for r in cur.fetchall()]


def verify_tat(engine, con, v: Verification, targets: list[dict]) -> None:
    from h_analyze.analytics.errors import AnalyticsError

    defs = [
        r[0]
        for r in con.execute(
            "select distinct tat_definition_code from main_core.fct_turnaround_times order by 1"
        ).fetchall()
    ]
    for definition in defs:
        obs = _observations(con, definition)
        for dim in [None, *DIMENSIONS]:
            col = DIMENSIONS.get(dim) if dim else None
            groups: dict[Any, list[dict]] = defaultdict(list)
            for r in obs:
                groups[r[col] if col else None].append(r)
            for batch in (list(TAT_METRICS), [*COUNT_METRICS, "tat_within_target_rate"]):
                req = {
                    "metrics": batch,
                    "tat_definition": definition,
                    "dimensions": [dim] if dim else [],
                    "compare_to_target": True,
                    "limit": 1000,
                }
                try:
                    res = engine.query(req)
                except AnalyticsError as exc:
                    if exc.code == "invalid_dimension_for_metric":
                        break
                    raise
                v.requests += 1
                rows = res["rows"]
                if dim:
                    v.same(
                        "count",
                        f"{definition}/{dim} group set",
                        sorted(map(str, (r["dimensions"][dim]["value"] for r in rows))),
                        sorted(map(str, groups)),
                    )
                for row in rows:
                    key = row["dimensions"][dim]["value"] if dim else None
                    members = groups.get(key, [])
                    _compare_row(
                        v, f"{definition}/{dim}={key}", row, members, batch, definition, dim, key, targets
                    )
                if dim and res["totals"]:
                    _compare_row(
                        v, f"{definition}/total", res["totals"], obs, batch, definition, None, None, targets
                    )


def _compare_row(
    v: Verification,
    label: str,
    row: dict,
    members: list[dict],
    batch: list[str],
    definition: str,
    dim: str | None,
    key: Any,
    targets: list[dict],
) -> None:
    elig = [r["tat_minutes"] for r in members if r["is_tat_eligible"]]
    vals = row["values"]
    if "tat_median_minutes" in batch:
        for m, (family, fn) in TAT_METRICS.items():
            v.num(family, f"{label} {m}", vals[m]["value"], fn(elig))
            v.num("count", f"{label} {m} n", vals[m]["n"], len(elig))
        # Target status of the median (contract: target_status, published rule).
        seg = {dim: key} if dim in SEGMENT_COLUMNS else {}
        t = resolve(targets, definition, seg)
        got = (row.get("target") or {}).get("tat_median_minutes", {}).get("status")
        want = o.published_target_status(
            o.quantile(elig, 0.5),
            t["threshold_minutes"] if t else None,
            t["amber_from_pct_of_threshold"] if t else 100.0,
        )
        v.same("target_status", f"{label} median target status", got, want)
    else:
        pop, n_elig = len(members), len(elig)
        v.num("count", f"{label} population", vals["tat_population_volume"]["value"], pop)
        v.num("count", f"{label} eligible", vals["tat_eligible_volume"]["value"], n_elig)
        v.num("count", f"{label} excluded", vals["tat_excluded_volume"]["value"], pop - n_elig)
        v.num(
            "rate",
            f"{label} exclusion rate",
            vals["tat_exclusion_rate"]["value"],
            (pop - n_elig) / pop if pop else None,
        )
        # Within-target share: each eligible row against ITS applicable target.
        within = []
        for r in members:
            if not r["is_tat_eligible"]:
                continue
            t = resolve(targets, definition, {s: r[c] for s, c in SEGMENT_COLUMNS.items()})
            if t is not None:
                within.append(r["tat_minutes"] <= t["threshold_minutes"])
        want = (sum(within) / len(within)) if within else None
        v.num("rate", f"{label} within-target share", vals["tat_within_target_rate"]["value"], want)


def verify_stages(engine, con, v: Verification) -> None:
    paths = [
        r[0]
        for r in con.execute(
            "select distinct pathway_code from main_core.fct_workflow_stage_durations order by 1"
        ).fetchall()
    ]
    for pathway in paths:
        cur = con.execute(
            "select workflow_id, stage_code, stage_minutes, path_total_minutes, is_complete_path "
            "from main_core.fct_workflow_stage_durations where pathway_code = ?",
            [pathway],
        )
        obs = [dict(zip([d[0] for d in cur.description], r, strict=True)) for r in cur.fetchall()]
        complete = [r for r in obs if r["is_complete_path"]]
        res = engine.query(
            {
                "metrics": [
                    "stage_mean_minutes",
                    "stage_total_minutes",
                    "stage_share_of_path_time",
                    "complete_path_volume",
                ],
                "pathway": pathway,
                "dimensions": ["workflow_stage"],
            }
        )
        v.requests += 1
        by: dict[str, list[dict]] = defaultdict(list)
        for r in complete:
            by[r["stage_code"]].append(r)
        path_totals = {r["workflow_id"]: r["path_total_minutes"] for r in complete}
        shares = []
        for row in res["rows"]:
            stage = row["dimensions"]["workflow_stage"]["value"]
            members = by.get(stage, [])
            x = [r["stage_minutes"] for r in members]
            label = f"{pathway}/{stage}"
            v.num("stage", f"{label} stage mean", row["values"]["stage_mean_minutes"]["value"], o.mean(x))
            v.num(
                "stage",
                f"{label} stage total",
                row["values"]["stage_total_minutes"]["value"],
                o.total(x) if x else None,
            )
            share = o.total(x) / o.total(r["path_total_minutes"] for r in members) if members else None
            v.num("stage", f"{label} stage share", row["values"]["stage_share_of_path_time"]["value"], share)
            v.num(
                "count",
                f"{label} complete paths",
                row["values"]["complete_path_volume"]["value"],
                len({r["workflow_id"] for r in members}),
            )
            if share is not None:
                shares.append(share)
        if shares:
            # Invariants: shares sum to 1, and stage totals decompose the path totals exactly.
            v.num("stage", f"{pathway} shares sum to 1", o.total(shares), 1.0)
            v.num(
                "stage",
                f"{pathway} stage totals = path totals",
                o.total(r["stage_minutes"] for r in complete),
                o.total(path_totals.values()),
            )


def verify_warehouse(db_path: Path | str) -> dict[str, Any]:
    import duckdb

    from h_analyze.analytics.engine import AnalyticsEngine

    v = Verification()
    targets = load_targets()
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        with AnalyticsEngine(db_path) as engine:
            verify_tat(engine, con, v, targets)
            verify_stages(engine, con, v)
    finally:
        con.close()
    return v.summary()
