"""The governed target-status rule (ADR-006, ADR-007).

ONE rule, used for row-level durations (mirrored in fct_turnaround_times.target_status, and
a test checks the two agree on every row) and for aggregate statistics such as a median:

    value <= threshold x amber_pct / 100   -> within_target
    value <= threshold                     -> approaching_target
    value >  threshold                     -> outside_target
    no applicable target                   -> no_target

Thresholds, comparator, unit, target type, provenance and the approaching band
(amber_from_pct_of_threshold) are configuration in analytics/dbt/seeds/seed_tat_targets.csv.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

STATUSES = ("within_target", "approaching_target", "outside_target", "no_target")


@dataclass(frozen=True)
class Target:
    target_code: str
    tat_definition_code: str
    segment_dimension: str
    segment_value: str | None
    threshold_minutes: float
    comparison: str
    unit: str
    target_type: str
    source_citation: str
    applicability: str
    effective_context: str
    amber_from_pct_of_threshold: float

    @property
    def approaching_from_minutes(self) -> float:
        return self.threshold_minutes * self.amber_from_pct_of_threshold / 100.0

    def to_dict(self, type_labels: dict[str, str] | None = None) -> dict[str, Any]:
        return {
            "target_code": self.target_code,
            "tat_definition": self.tat_definition_code,
            "segment": None if self.segment_dimension == "all"
            else {"dimension": self.segment_dimension, "value": self.segment_value},
            "threshold": self.threshold_minutes,
            "approaching_from": self.approaching_from_minutes,
            "comparator": self.comparison,
            "unit": self.unit,
            "target_type": self.target_type,
            "target_type_label": (type_labels or {}).get(self.target_type, self.target_type),
            "provenance": self.source_citation,
            "applicability": self.applicability,
            "context": self.effective_context,
        }


def target_status(value: float | None, threshold: float | None, amber_pct: float | None) -> str | None:
    """Status of a value against a `lte` target. None when there is no value to compare."""
    if threshold is None:
        return "no_target"
    if value is None:
        return None
    pct = 100.0 if amber_pct is None else float(amber_pct)
    if value <= threshold * pct / 100.0:
        return "within_target"
    if value <= threshold:
        return "approaching_target"
    return "outside_target"


def resolve_target(targets: list[Target], segment: dict[str, Any]) -> Target | None:
    """The applicable target: a segment-specific one beats the definition-wide ('all') one.

    `segment` maps segment-dimension names (lab_priority, acuity) to the single value the
    result row is restricted to, when it is restricted to exactly one value.
    """
    for t in targets:
        if t.segment_dimension != "all" and str(segment.get(t.segment_dimension)) == str(t.segment_value):
            return t
    for t in targets:
        if t.segment_dimension == "all":
            return t
    return None


def evaluate(value: float | None, target: Target | None, status_labels: dict[str, str]) -> dict[str, Any]:
    """Target comparison block for one statistic."""
    if target is None:
        return {"target_code": None, "status": "no_target",
                "status_label": status_labels.get("no_target", "No target")}
    if target.comparison != "lte":  # pragma: no cover - seed test restricts comparison to lte
        raise ValueError(f"unsupported comparator {target.comparison}")
    status = target_status(value, target.threshold_minutes, target.amber_from_pct_of_threshold)
    return {
        "target_code": target.target_code,
        "threshold": target.threshold_minutes,
        "approaching_from": target.approaching_from_minutes,
        "target_type": target.target_type,
        "status": status,
        "status_label": status_labels.get(status, "Not evaluated") if status else "Not evaluated",
        "gap": None if value is None else round(value - target.threshold_minutes, 4),
    }
