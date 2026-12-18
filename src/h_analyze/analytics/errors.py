"""Structured errors of the governed analytics layer (docs/analytical-api-contract.md)."""

from __future__ import annotations

from typing import Any

# Every code a caller can receive. The contract document lists the same set; a test keeps
# them in step.
ERROR_CODES = {
    "invalid_request": "The request is not a JSON object of the documented shape.",
    "unknown_parameter": "A request field that the contract does not define.",
    "calendar_analysis_unavailable": "A calendar concept (date, month, weekday...) was requested.",
    "unknown_metric": "A metric key that is not in the registry.",
    "incompatible_metrics": "Metrics of one request must share a source.",
    "too_many_metrics": "More metrics than the request limit.",
    "missing_parameter": "The metric's source needs a TAT definition or pathway.",
    "unknown_tat_definition": "Not an active TAT definition of this build.",
    "unknown_pathway": "Not a governed workflow pathway of this build.",
    "unknown_dimension": "A dimension key that is not in the registry.",
    "invalid_dimension_for_metric": "The dimension does not apply to this metric, source or definition.",
    "too_many_dimensions": "More grouping dimensions than the request limit.",
    "missing_required_dimension": "The metric is only meaningful grouped by a specific dimension.",
    "invalid_filter": "A filter that is malformed or not filterable.",
    "invalid_filter_value": "A filter value that is not an allowed value of the dimension.",
    "invalid_order": "order_by must name a requested metric or dimension, asc or desc.",
    "invalid_limit": "limit must be an integer within the request limit.",
    "target_not_available": "Target comparison is only defined for TAT metrics.",
    "not_public": "The metric or data tier may not be served to a public audience.",
    "warehouse_unavailable": "The warehouse for this target has not been built.",
    "disclosure_audit_failed": "A public output could not be made safe by complementary suppression.",
}


class AnalyticsError(Exception):
    """A rejected request. Serialises to {"error": {"code", "message", "details"}}."""

    def __init__(self, code: str, message: str, details: dict[str, Any] | None = None):
        if code not in ERROR_CODES:  # pragma: no cover - programming error
            raise ValueError(f"undeclared error code {code}")
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}

    def to_dict(self) -> dict[str, Any]:
        return {"error": {"code": self.code, "message": self.message, "details": self.details}}


class RegistryError(Exception):
    """The registry files are invalid. Carries every problem found, not just the first."""

    def __init__(self, problems: list[str]):
        super().__init__("invalid metric registry:\n  - " + "\n  - ".join(problems))
        self.problems = problems
