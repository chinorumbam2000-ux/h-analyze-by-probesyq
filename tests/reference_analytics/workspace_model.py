"""Reference model of the Healthcare Data Workspace (statistical contract: workspace_eligibility).

Takes the raw text of an uploaded CSV and a confirmed mapping, and derives, in plain Python:
row exclusions, measure eligibility, flags, the row summary, every statistic per group and
filter, stage contribution, data reliability and the expected interpretation facts.

It shares no code with web/src/workspace (TypeScript + DuckDB-Wasm). The workflow templates
below (timestamp order, named spans, key fields, conditional events) are product definitions
restated from ADR-011, not imported.
"""

from __future__ import annotations

import csv
import io
import math
from collections import Counter, defaultdict
from datetime import datetime

from . import oracle as o

NONE = "__none__"

# Workflow templates (ADR-011): timestamp roles in workflow order, conditional events,
# named spans, workflow-key roles, dimension roles in template order, primary preferences.
TEMPLATES = {
    "lab": {
        "id": "specimen_id",
        "key_roles": ["specimen_id", "test"],
        "dimensions": ["test", "test_category", "priority", "care_unit", "department", "shift"],
        "timestamps": [
            "order_time",
            "collection_time",
            "receipt_time",
            "analysis_start_time",
            "result_time",
            "verification_time",
            "interface_time",
        ],
        "conditional": [],
        "spans": [
            ("collection_time", "result_time"),
            ("order_time", "result_time"),
            ("receipt_time", "result_time"),
            ("collection_time", "verification_time"),
        ],
        "preferred": ["collection_time__result_time", "order_time__result_time", "receipt_time__result_time"],
    },
    "ed": {
        "id": "encounter_id",
        "key_roles": ["encounter_id"],
        "dimensions": ["department", "encounter_type", "acuity", "arrival_mode", "disposition", "care_unit"],
        "timestamps": [
            "arrival_time",
            "triage_time",
            "provider_time",
            "diagnostic_time",
            "disposition_time",
            "admission_time",
            "departure_time",
        ],
        "conditional": ["admission_time"],
        "spans": [
            ("arrival_time", "departure_time"),
            ("arrival_time", "triage_time"),
            ("arrival_time", "provider_time"),
            ("arrival_time", "disposition_time"),
            ("arrival_time", "admission_time"),
            ("admission_time", "departure_time"),
        ],
        "preferred": ["arrival_time__departure_time"],
    },
}
MAX_METRICS = 10
TS_FORMATS = ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d")

# Contract constants (statistical-contract.yml); checked against the YAML by test_assurance_contract.
MIN_N = {"median": 10, "mean": 10, "p25": 10, "p75": 10, "within_target_share": 10, "p10": 30, "p90": 30}
MIN_COMPLETE_PATHS = 20
RELIABILITY_RULES = {
    "eligible_n": {"moderate_below": 100, "limited_below": 30},
    "exclusion_rate": {"moderate_from": 0.10, "limited_from": 0.30},
    "missing_timestamp_rate": {"moderate_from": 0.10, "limited_from": 0.30},
    "duplicate_rate": {"moderate_from": 0.02, "limited_from": 0.10},
    "chronology_invalid_rate": {"moderate_from": 0.02, "limited_from": 0.10},
    "unresolved_mapping": {"limited_from": 1},
}
GROUP_RELIABILITY = {"limited_below": 10, "moderate_below": 30}
SIMILAR_BELOW = 0.05
MEANINGFUL_FROM = 0.10
UPPER_TAIL_FROM = 2.0
MATERIAL_EXCLUSION_FROM = 0.05
MATERIAL_FLAGGED_FROM = 0.05
UNSPECIFIED = {"__none__", "UNATTRIBUTED", "UNKNOWN", "NOT RECORDED"}
LEVELS = ["strong", "moderate", "limited"]


def parse_ts(text: str | None) -> datetime | None:
    if text is None:
        return None
    for fmt in TS_FORMATS:
        try:
            return datetime.strptime(text, fmt)
        except ValueError:
            continue
    return None


def derive_metrics(workflow: str, mapped: list[str]) -> list[dict]:
    t = TEMPLATES[workflow]
    order = [r for r in t["timestamps"] if r in mapped]
    chain = [r for r in order if r not in t["conditional"]]
    out: list[dict] = []

    def add(start: str, end: str, in_path: bool) -> None:
        for m in out:
            if m["start"] == start and m["end"] == end:
                m["in_path"] = m["in_path"] or in_path
                return
        out.append(
            {"key": f"{start}__{end}", "start": start, "end": end, "in_path": in_path, "primary": False}
        )

    for a, b in zip(chain, chain[1:], strict=False):
        add(a, b, True)
    if len(chain) >= 3:
        add(chain[0], chain[-1], False)
    for s, e in t["spans"]:
        if s in mapped and e in mapped:
            add(s, e, False)
    if not out:
        return out
    widest = f"{chain[0]}__{chain[-1]}" if len(chain) >= 2 else out[0]["key"]
    primary_key = next((k for k in t["preferred"] if any(m["key"] == k for m in out)), widest)
    primary = next((m for m in out if m["key"] == primary_key), out[0])
    primary["primary"] = True
    rest = sorted((m for m in out if m is not primary), key=lambda m: not m["in_path"])  # stable
    return [primary, *rest][:MAX_METRICS]


def read_rows(text: str, mapping: dict[str, str]) -> list[dict[str, str | None]]:
    """Rows as role -> raw text (empty field -> None)."""
    reader = csv.reader(io.StringIO(text))
    header = next(reader)
    rows = []
    for rec in reader:
        if not rec:
            continue
        row: dict[str, str | None] = {}
        for i, name in enumerate(header):
            role = mapping.get(name)
            if role:
                v = rec[i] if i < len(rec) else ""
                row[role] = v if v != "" else None
        rows.append(row)
    return rows


class ReferenceWorkspace:
    def __init__(
        self, text: str, workflow: str, mapping: dict[str, str], targets: dict[str, float] | None = None
    ):
        self.workflow = workflow
        t = TEMPLATES[workflow]
        self.t = t
        roles = set(mapping.values())
        self.dims = [d for d in t["dimensions"] if d in roles]
        self.ts = [r for r in t["timestamps"] if r in roles]
        self.metrics = derive_metrics(workflow, self.ts)
        self.primary = self.metrics[0]["key"]
        self.targets = {k: float(v) for k, v in (targets or {}).items() if v and v > 0}
        self.rows = read_rows(text, mapping)
        self._row_level()
        self._measures()
        self._flags()

    # ----------------------------------------------------------------- row level
    def _key(self, row: dict) -> str | None:
        ident = row.get(self.t["id"])
        if ident is None:
            return None
        parts = [row.get(r) for r in self.t["key_roles"] if r in self._mapped_roles]
        return " | ".join(p for p in parts if p is not None)

    def _row_level(self) -> None:
        self._mapped_roles = {
            r for row in self.rows[:1] for r in row
        }  # every mapped role is a key of each row
        keys = [self._key(r) for r in self.rows]
        fps = [
            (k, *(r.get(d) for d in self.dims), *(r.get(x) for x in self.ts))
            for k, r in zip(keys, self.rows, strict=True)
        ]
        seen: Counter = Counter()
        variants: dict[str, set] = defaultdict(set)
        for k, fp in zip(keys, fps, strict=True):
            if k is not None:
                variants[k].add(fp)
        self.row_exclusion: list[str | None] = []
        for k, fp in zip(keys, fps, strict=True):
            seen[fp] += 1
            if k is None:
                self.row_exclusion.append("missing_identifier")
            elif seen[fp] > 1:
                self.row_exclusion.append("duplicate_record")
            elif len(variants[k]) > 1:
                self.row_exclusion.append("conflicting_duplicate")
            else:
                self.row_exclusion.append(None)

    # ----------------------------------------------------------------- measures
    def _measures(self) -> None:
        cond = set(self.t["conditional"])
        self.status: dict[str, list[str]] = {}
        self.minutes: dict[str, list[float | None]] = {}
        self.start_time: dict[str, list[datetime | None]] = {}
        for m in self.metrics:
            s, e = m["start"], m["end"]
            st, mins, starts = [], [], []
            for i, row in enumerate(self.rows):
                rs, re_ = row.get(s), row.get(e)
                ts, te = parse_ts(rs), parse_ts(re_)
                if self.row_exclusion[i]:
                    status = self.row_exclusion[i]
                elif s in cond and rs is None:
                    status = f"not_applicable:{s}"
                elif e in cond and re_ is None:
                    status = f"not_applicable:{e}"
                elif rs is None:
                    status = f"missing:{s}"
                elif re_ is None:
                    status = f"missing:{e}"
                elif ts is None:
                    status = f"malformed:{s}"
                elif te is None:
                    status = f"malformed:{e}"
                elif te < ts:
                    status = f"negative_duration:{m['key']}"
                else:
                    status = "eligible"
                st.append(status)
                mins.append((te - ts).total_seconds() / 60.0 if status == "eligible" else None)
                starts.append(ts if status == "eligible" else None)
            self.status[m["key"]] = st
            self.minutes[m["key"]] = mins
            self.start_time[m["key"]] = starts

    def _flags(self) -> None:
        flags: list[tuple[int, str, str, str, str | None]] = []
        for i, ex in enumerate(self.row_exclusion):
            if ex:
                flags.append((i, ex, "excluded", "row", None))
        for m in self.metrics:
            k = m["key"]
            for i, st in enumerate(self.status[k]):
                if st != "eligible" and self.row_exclusion[i] is None:
                    flags.append(
                        (
                            i,
                            st,
                            "not_applicable" if st.startswith("not_applicable:") else "excluded",
                            "measure",
                            k,
                        )
                    )
            elig = [x for x in self.minutes[k] if x is not None]
            for i, x in enumerate(self.minutes[k]):
                if x is not None and x == 0:
                    flags.append((i, f"zero_duration:{k}", "flagged", "measure", k))
            if elig:
                logs = [math.log(max(x, 1.0)) for x in elig]
                q1, q3 = o.quantile(logs, 0.25), o.quantile(logs, 0.75)
                upper = math.exp(q3 + 3 * (q3 - q1))
                for i, x in enumerate(self.minutes[k]):
                    if x is not None and x > upper and upper > 0:
                        flags.append((i, f"extreme_duration:{k}", "flagged", "measure", k))
        p = self.primary
        for i, st in enumerate(self.status[p]):
            if st == "eligible" and any(
                self.status[m["key"]][i].startswith("negative_duration:") for m in self.metrics
            ):
                flags.append((i, "out_of_sequence", "flagged", "row", p))
        self.flags = flags

    # ----------------------------------------------------------------- summaries
    def quality(self) -> dict:
        p = self.primary
        issue = set()
        for i, _reason, action, scope, _m in self.flags:
            if action == "flagged" or (action == "excluded" and scope == "measure"):
                issue.add(i)
        n = len(self.rows)
        pop = excluded = flagged = ready = 0
        for i in range(n):
            ex = self.row_exclusion[i]
            elig = self.status[p][i] == "eligible"
            if ex is None:
                pop += 1
            if ex is not None or not elig:
                excluded += 1
            elif i in issue:
                flagged += 1
            else:
                ready += 1
        return {"sourceRows": n, "population": pop, "ready": ready, "flagged": flagged, "excluded": excluded}

    def reasons(self) -> list[dict]:
        groups: dict[tuple, set] = defaultdict(set)
        for i, reason, action, scope, metric in self.flags:
            groups[(reason, action, scope, metric)].add(i)
        out = [
            {"code": r, "action": a, "scope": s, "metric": m, "rows": len(ix)}
            for (r, a, s, m), ix in groups.items()
        ]
        return sorted(out, key=lambda x: (-x["rows"], x["code"], x["metric"] or ""))

    def metric_facts(self) -> list[dict]:
        out = []
        for m in self.metrics:
            k = m["key"]
            pop = sum(1 for ex in self.row_exclusion if ex is None)
            elig = sum(1 for st in self.status[k] if st == "eligible")
            flagged = len({i for i, _r, a, _s, mk in self.flags if a == "flagged" and mk == k})
            out.append(
                {**m, "population": pop, "eligible": elig, "flagged": flagged, "target": self.targets.get(k)}
            )
        return out

    def dimension_values(self) -> dict[str, list[dict]]:
        out = {}
        for d in self.dims:
            c = Counter(
                (r.get(d) or NONE) for r, ex in zip(self.rows, self.row_exclusion, strict=True) if ex is None
            )
            out[d] = [{"value": v, "n": n} for v, n in sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))]
        return out

    def observations(self, metric: str, flt: tuple[str, str] | None = None) -> list[tuple[int, float, dict]]:
        out = []
        for i, x in enumerate(self.minutes[metric]):
            if x is None:
                continue
            dims = {d: (self.rows[i].get(d) or NONE) for d in self.dims}
            dims["hour_of_day"] = str(self.start_time[metric][i].hour)
            if flt and dims.get(flt[0]) != flt[1]:
                continue
            out.append((i, x, dims))
        return out

    def stats(self, metric: str, flt: tuple[str, str] | None = None) -> dict:
        return o.summary([x for _i, x, _d in self.observations(metric, flt)], self.targets.get(metric))

    def groups(self, metric: str, dim: str, flt: tuple[str, str] | None = None) -> list[dict]:
        by: dict[str, list[float]] = defaultdict(list)
        for _i, x, d in self.observations(metric, flt):
            by[d[dim]].append(x)
        return [{"value": v, **o.summary(xs, self.targets.get(metric))} for v, xs in sorted(by.items())]

    def stages(self, flt: tuple[str, str] | None = None) -> dict | None:
        path = [m["key"] for m in self.metrics if m["in_path"]]
        if len(path) < 2:
            return None
        obs = {k: {i: x for i, x, _d in self.observations(k, flt)} for k in path}
        complete = [i for i in range(len(self.rows)) if all(i in obs[k] for k in path)]
        if not complete:
            return {"completePaths": 0, "stages": []}
        totals = {k: o.total(obs[k][i] for i in complete) for k in path}
        grand = o.total(totals.values())
        stages = [
            {
                "metric": k,
                "total": totals[k],
                "mean": o.mean([obs[k][i] for i in complete]),
                "median": o.median([obs[k][i] for i in complete]),
                "share": totals[k] / grand if grand > 0 else 0.0,
            }
            for k in path
        ]
        return {"completePaths": len(complete), "stages": stages}

    # ----------------------------------------------------------------- reliability
    def reliability(self) -> dict:
        q = self.quality()
        p = self.primary
        n_src = q["sourceRows"] or 1
        pop = q["population"] or 1
        reasons = self.reasons()
        dup = sum(r["rows"] for r in reasons if r["code"] in ("duplicate_record", "conflicting_duplicate"))
        missing = sum(
            1
            for i, st in enumerate(self.status[p])
            if self.row_exclusion[i] is None and (st.startswith("missing:") or st.startswith("malformed:"))
        )
        chrono = sum(1 for st in self.status[p] if st.startswith("negative_duration:")) + len(
            {i for i, r, _a, _s, _m in self.flags if r == "out_of_sequence"}
        )
        inputs = {
            "eligible_n": sum(1 for st in self.status[p] if st == "eligible"),
            "exclusion_rate": q["excluded"] / n_src,
            "missing_timestamp_rate": missing / pop,
            "duplicate_rate": dup / n_src,
            "chronology_invalid_rate": chrono / pop,
            "unresolved_mapping": 0,
        }
        return {"level": reliability_level(inputs), "inputs": inputs}


def reliability_level(inputs: dict) -> str:
    worst = 0
    for key, rule in RELIABILITY_RULES.items():
        v = inputs.get(key)
        if v is None:
            continue
        lvl = 0
        if "limited_below" in rule and v < rule["limited_below"]:
            lvl = 2
        elif "moderate_below" in rule and v < rule["moderate_below"]:
            lvl = 1
        if "limited_from" in rule and v >= rule["limited_from"]:
            lvl = 2
        elif "moderate_from" in rule and v >= rule["moderate_from"]:
            lvl = max(lvl, 1)
        worst = max(worst, lvl)
    return LEVELS[worst]


def group_reliability(n: int, dataset_level: str) -> str:
    lvl = 2 if n < GROUP_RELIABILITY["limited_below"] else 1 if n < GROUP_RELIABILITY["moderate_below"] else 0
    return LEVELS[max(lvl, LEVELS.index(dataset_level))]


# --------------------------------------------------------------------- interpretation facts
def _specified(value: str) -> bool:
    return value != NONE and value.upper() not in UNSPECIFIED


def comparison_facts(groups: list[dict], stat: str = "median") -> dict | None:
    """Highest and lowest rank-eligible groups (contract: group_ranking, interpretation)."""
    ranked = o.rank_groups(
        [{**g, "label": g["value"]} for g in groups if _specified(g["value"])],
        stat,
        MIN_N[stat],
    )
    if len(ranked) < 2:
        return None
    hi, lo = ranked[0], ranked[-1]
    pct = o.percentage_difference(hi[stat], lo[stat])
    rel = None if lo[stat] == 0 else (hi[stat] - lo[stat]) / lo[stat]
    if hi[stat] == lo[stat]:
        direction = "similar"
    elif rel is not None and rel < SIMILAR_BELOW:
        direction = "similar"
    else:
        direction = "higher"
    return {
        "high": hi["value"],
        "high_value": hi[stat],
        "high_n": hi["n"],
        "low": lo["value"],
        "low_value": lo[stat],
        "low_n": lo["n"],
        "second": ranked[1]["value"],
        "absolute_difference": hi[stat] - lo[stat],
        "percentage_difference": pct,
        "relative": rel,
        "direction": direction,
        "eligible_groups": len(ranked),
    }


def distribution_facts(s: dict) -> dict:
    med, p90 = s["median"], s["p90"]
    tail = (
        med is not None
        and p90 is not None
        and med > 0
        and s["n"] >= MIN_N["p90"]
        and p90 / med >= UPPER_TAIL_FROM
    )
    return {"upper_tail": bool(tail), "median": med, "p90": p90, "n": s["n"]}


def bottleneck_facts(st: dict | None) -> dict | None:
    if not st or len(st["stages"]) < 2 or st["completePaths"] < MIN_COMPLETE_PATHS:
        return None
    ranked = sorted(st["stages"], key=lambda s: -s["share"])
    top, nxt = ranked[0], ranked[1]
    return {
        "stage": top["metric"],
        "share": top["share"],
        "next": nxt["metric"],
        "next_share": nxt["share"],
        "difference_points": (top["share"] - nxt["share"]) * 100,
        "paths": st["completePaths"],
    }


def executive_selection(ref: ReferenceWorkspace) -> list[dict]:
    """Executive Summary findings in contract order: primary, group difference, bottleneck, target,
    data quality, distribution (first five that meet their evidence rules)."""
    p = ref.primary
    tot = ref.stats(p)
    out: list[dict] = []
    if tot["n"] >= MIN_N["median"]:
        out.append({"kind": "primary", "metric": p, "median": tot["median"], "n": tot["n"]})
    best = None
    for d in ref.dims:
        groups = ref.groups(p, d)
        if len({g["value"] for g in groups}) < 2:
            continue
        f = comparison_facts(groups)
        if not f or f["relative"] is None or f["relative"] < MEANINGFUL_FROM:
            continue
        if best is None or f["relative"] > best[1]["relative"]:
            best = (d, f)
    if best:
        out.append(
            {
                "kind": "group_difference",
                "dimension": best[0],
                "high": best[1]["high"],
                "low": best[1]["low"],
                "high_value": best[1]["high_value"],
                "low_value": best[1]["low_value"],
            }
        )
    b = bottleneck_facts(ref.stages())
    if b:
        out.append({"kind": "bottleneck", "stage": b["stage"], "share": b["share"]})
    if p in ref.targets and tot["n"] >= MIN_N["within_target_share"]:
        out.append({"kind": "target", "within": tot["within_target_share"], "threshold": ref.targets[p]})
    q = ref.quality()
    src = q["sourceRows"] or 1
    if q["excluded"] / src >= MATERIAL_EXCLUSION_FROM or q["flagged"] / src >= MATERIAL_FLAGGED_FROM:
        top = next((r for r in ref.reasons() if r["action"] != "not_applicable"), None)
        if top:
            out.append({"kind": "quality", "code": top["code"], "rows": top["rows"]})
    dist = distribution_facts(tot)
    if dist["upper_tail"]:
        out.append({"kind": "distribution", "median": dist["median"], "p90": dist["p90"]})
    return out[:5]
