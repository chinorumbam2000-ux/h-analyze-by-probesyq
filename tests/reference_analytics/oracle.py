"""Reference statistics (statistical contract v1.0.0), standard library only.

Every function is written directly from the contract's definition: sort, explicit
interpolation, direct sums. No production code, no DuckDB, no numpy.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Sequence

CONTRACT_VERSION = "1.0.0"
ABS_TOL = 1.0e-6
REL_TOL = 1.0e-9


def _eligible(values: Iterable[float | None]) -> list[float]:
    return [float(v) for v in values if v is not None]


def count(values: Iterable[object]) -> int:
    return sum(1 for _ in values)


def mean(values: Iterable[float | None]) -> float | None:
    xs = _eligible(values)
    if not xs:
        return None
    return math.fsum(xs) / len(xs)


def total(values: Iterable[float | None]) -> float:
    return math.fsum(_eligible(values))


def minimum(values: Iterable[float | None]) -> float | None:
    xs = _eligible(values)
    return min(xs) if xs else None


def maximum(values: Iterable[float | None]) -> float | None:
    xs = _eligible(values)
    return max(xs) if xs else None


def quantile(values: Iterable[float | None], p: float) -> float | None:
    """Continuous linear interpolation (type 7): h = p(n - 1); x[j] + g(x[j+1] - x[j])."""
    if not 0.0 <= p <= 1.0:
        raise ValueError("p must be within [0, 1]")
    xs = sorted(_eligible(values))
    n = len(xs)
    if n == 0:
        return None
    h = p * (n - 1)
    j = math.floor(h)
    g = h - j
    if j >= n - 1:
        return xs[n - 1]
    return xs[j] + g * (xs[j + 1] - xs[j])


def median(values: Iterable[float | None]) -> float | None:
    return quantile(values, 0.5)


def within_target_share(values: Iterable[float | None], threshold: float) -> float | None:
    xs = _eligible(values)
    if not xs:
        return None
    return sum(1 for x in xs if x <= threshold) / len(xs)


def workspace_target_status(value: float | None, threshold: float | None) -> str | None:
    if threshold is None or value is None:
        return None
    return "within_target" if value <= threshold else "outside_target"


def published_target_status(value: float | None, threshold: float | None, amber_pct: float) -> str | None:
    if threshold is None:
        return "no_target"
    if value is None:
        return None
    if value <= threshold * amber_pct / 100.0:
        return "within_target"
    if value <= threshold:
        return "approaching_target"
    return "outside_target"


def absolute_difference(a: float, b: float) -> float:
    return a - b


def percentage_difference(a: float, b: float) -> float | None:
    """(a - b) / b x 100; undefined when the reference b is 0."""
    if b == 0:
        return None
    return (a - b) / b * 100.0


def rank_groups(groups: Sequence[dict], stat: str, min_n: int) -> list[dict]:
    """Groups eligible for ranking (n >= min_n, value present), highest first.

    Ties: larger n first, then label ascending (contract: group_ranking).
    """
    ok = [g for g in groups if g.get(stat) is not None and g["n"] >= min_n]
    return sorted(ok, key=lambda g: (-g[stat], -g["n"], str(g["label"])))


def summary(values: Sequence[float], threshold: float | None = None) -> dict:
    """Every workspace statistic of one group."""
    out = {
        "n": len(values),
        "median": median(values),
        "mean": mean(values),
        "p10": quantile(values, 0.1),
        "p25": quantile(values, 0.25),
        "p75": quantile(values, 0.75),
        "p90": quantile(values, 0.9),
        "min": minimum(values),
        "max": maximum(values),
    }
    if threshold is not None:
        out["within_target_share"] = within_target_share(values, threshold)
    return out


def close(a: float | None, b: float | None, abs_tol: float = ABS_TOL, rel_tol: float = REL_TOL) -> bool:
    if a is None or b is None:
        return a is None and b is None
    return abs(a - b) <= abs_tol or abs(a - b) <= rel_tol * abs(b)
