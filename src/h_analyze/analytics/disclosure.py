"""Public disclosure control: primary and complementary suppression with an exact audit (ADR-008).

A public output (one public result, one public product, or the whole dashboard snapshot) is
protected as one unit, because a reader can combine everything in it:

1. Primary suppression (engine): a patient-derived cell whose n, or rate numerator k, is
   1 to public_min_cell_size - 1 is withheld.
2. Statements: every published count is mapped to the exact set of entities it counts
   (ED stays, specimens, result rows), read from the warehouse through each source's
   entity_key. A cell reveals its n, and a rate also reveals k = value x n. Equal entity
   sets are one statement, so the same group seen in two visuals or two filter slices is
   recognised as the same number.
3. Line rule: inside a result, a line (a 1-D breakdown, or a row or column of a 2-D one)
   never has exactly one withheld count; the smallest shown cell of the line is withheld
   too, everywhere it is published.
4. Exact audit: per entity type, the published counts are linear equations in the unknown
   sizes of "atoms" (entities with the same membership in every statement). A withheld
   small count is derivable if and only if its vector lies in the row space of the shown
   counts. The audit decides this exactly, by Gaussian elimination modulo the prime
   2^31 - 1, for every withheld small count and for the sum of the withheld cells of every
   line (which must not be a derivable 1-10). Where it finds a derivation, a shown count
   used by that derivation is withheld, and the audit runs again until nothing is derivable.

Atoms only include combinations that actually occur, so the audit assumes a reader knows
which combinations are empty: stricter than reality. Whole-definition accounting cells
(policy disclosure.accounting) are shown exactly and are part of what a reader knows.
The audit never changes an internal (developer) result.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from h_analyze.analytics.engine import AnalyticsEngine, CellRef, QueryRun
from h_analyze.analytics.errors import AnalyticsError

PRIME = 2_147_483_647  # 2^31 - 1: products of two residues fit in int64

# Funnel steps (ops_tat_population_funnel) that count workflows, as entity predicates of
# the same definition. Steps that count raw source rows are pipeline metadata.
FUNNEL_ENTITY_STEPS = ("workflow_instances", "out_of_population", "in_population", "excluded", "eligible")
FUNNEL_SOURCE_ROW_STEPS = ("source_rows", "staged_rows")


@dataclass(eq=False)
class Statement:
    """One published (or withheld) count: the sorted entity ids it counts. An id repeats when
    one entity contributes several counted rows (e.g. stage rows of one workflow)."""

    universe: str
    members: tuple[int, ...]
    refs: list[tuple[CellRef, str]] = field(default_factory=list)

    @property
    def value(self) -> int:
        return len(self.members)


@dataclass
class AuditReport:
    cells: int = 0
    primary: int = 0
    complementary: int = 0
    statements: int = 0
    rounds: int = 0
    universes: dict[str, dict[str, int]] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "method": "primary + complementary suppression, exact linear audit (ADR-008)",
            "result": "passed",
            "patient_derived_cells": self.cells,
            "withheld_cells": self.primary + self.complementary,
            "withheld_primary": self.primary,
            "withheld_complementary": self.complementary,
            "audited_counts": self.statements,
            "audit_rounds": self.rounds,
            "universes": self.universes,
        }


# ----------------------------------------------------------------------------- linear algebra
def in_row_space(displayed: np.ndarray, targets: np.ndarray) -> np.ndarray:
    """For each target row: is it a linear combination of the displayed rows? Exact over GF(p).

    Integer 0/1/2 incidence rows; a rational combination exists iff one exists modulo a large
    prime except for primes dividing a minor, which for these small integer matrices do not
    reach 2^31 - 1 in practice (the tests cross-check against exact rational elimination).
    """
    if targets.shape[0] == 0:
        return np.zeros(0, dtype=bool)
    if displayed.shape[0] == 0:
        return ~np.any(targets != 0, axis=1)
    m = np.vstack([displayed, targets]).astype(np.int64) % PRIME
    nd = displayed.shape[0]
    active = np.ones(m.shape[0], dtype=bool)
    # Sparse columns first keeps fill-in low.
    for c in np.argsort((m[:nd] != 0).sum(axis=0), kind="stable"):
        cand = np.flatnonzero((m[:nd, c] != 0) & active[:nd])
        if cand.size == 0:
            continue
        r = cand[np.argmin((m[cand] != 0).sum(axis=1))]
        active[r] = False
        m[r] = (m[r] * pow(int(m[r, c]), PRIME - 2, PRIME)) % PRIME
        rows = np.flatnonzero((m[:, c] != 0) & active)
        if rows.size:
            f = m[rows, c][:, None]
            m[rows] = (m[rows] - f * m[r][None, :]) % PRIME
    return ~np.any(m[nd:] != 0, axis=1)


def combination(displayed: np.ndarray, target: np.ndarray) -> np.ndarray:
    """Coefficients of one combination of displayed rows equal to target (for remedies only)."""
    y, *_ = np.linalg.lstsq(displayed.T.astype(float), target.astype(float), rcond=None)
    return y


# ----------------------------------------------------------------------------- statements
class _Statements:
    def __init__(self) -> None:
        self.by_key: dict[tuple[str, tuple[int, ...]], Statement] = {}
        self.of_ref: dict[int, dict[str, Statement]] = defaultdict(dict)

    def add(self, ref: CellRef, quantity: str, universe: str, ids: list[int]) -> None:
        members = tuple(sorted(ids))
        st = self.by_key.get((universe, members))
        if st is None:
            st = self.by_key[(universe, members)] = Statement(universe, members)
        st.refs.append((ref, quantity))
        self.of_ref[id(ref)][quantity] = st


def _funnel_statements(engine: AnalyticsEngine, refs: list[CellRef], into: _Statements) -> None:
    """Funnel steps are whole-definition workflow counts: map each to its entity set and check
    that it equals the published value (so the funnel says nothing the model does not know)."""
    vr = refs[0].vr
    universe = engine.entity_universe(vr)
    fact = next(s for s in engine.registry.sources.values()
                if s.workflow_type == universe and s.entity_key)
    tat = engine.registry.sources["fct_turnaround_times"]
    instances = [r[0] for r in engine.con.execute(
        f"select {fact.entity_key} from {fact.relation}").fetchall()]
    rows = engine.con.execute(
        f"select {tat.entity_key}, is_tat_eligible from {tat.relation} where tat_definition_code = ?",
        [vr.param_value]).fetchall()
    in_pop = {r[0] for r in rows}
    sets = {
        "workflow_instances": instances,
        "out_of_population": [e for e in instances if e not in in_pop],
        "in_population": list(in_pop),
        "excluded": [r[0] for r in rows if not r[1]],
        "eligible": [r[0] for r in rows if r[1]],
    }
    for ref in refs:
        step = ref.key[0] if ref.key else None
        if step in FUNNEL_SOURCE_ROW_STEPS:
            continue
        if step not in sets:
            raise AnalyticsError("disclosure_audit_failed", f"Funnel step {step!r} has no entity mapping.")
        shown = ref.cell.get("value")
        if shown is not None and shown != len(sets[step]):
            raise AnalyticsError("disclosure_audit_failed",
                                 f"Funnel step {step} ({vr.param_value}) does not match its entity set.")
        into.add(ref, "n", universe, sets[step])


def build_statements(engine: AnalyticsEngine, refs: list[CellRef]) -> _Statements:
    out = _Statements()
    groups: dict[tuple[int, tuple[str, ...]], list[CellRef]] = defaultdict(list)
    for ref in refs:
        groups[(id(ref.vr), tuple(d.key for d in ref.dims))].append(ref)
    for group in groups.values():
        vr = group[0].vr
        if vr.source.key == "ops_tat_population_funnel":
            _funnel_statements(engine, group, out)
            continue
        metrics = list({r.metric.key: r.metric for r in group}.values())
        table = engine.entity_statements(vr, group[0].dims, metrics)
        universe = engine.entity_universe(vr)
        for ref in group:
            by_q = table.get(ref.key, {})
            for quantity, _c, _e, _d in engine._statement_specs(ref.metric):
                out.add(ref, quantity, universe, by_q.get((ref.metric.key, quantity), []))
    return out


# ----------------------------------------------------------------------------- protection
class _Protector:
    def __init__(self, engine: AnalyticsEngine, refs: list[CellRef], priority: dict[int, int] | None = None):
        self.engine = engine
        self.min_cell = engine.min_cell
        self.refs = refs
        self.priority = priority or {}
        self.st = build_statements(engine, refs)
        self._shown: set[int] | None = None
        self._clean: dict[str, tuple[frozenset[int], frozenset[Any]]] = {}
        self.lines: dict[tuple[Any, ...], list[CellRef]] = defaultdict(list)
        for ref in refs:
            for line in ref.lines:
                self.lines[line].append(ref)

    # -- state
    def hidden(self, ref: CellRef) -> bool:
        return ref.cell.get("status") == self.engine.suppressed_status

    def shown_quantities(self, ref: CellRef) -> set[str]:
        if self.hidden(ref):
            return set()
        q = set()
        if ref.cell.get("n") is not None:
            q.add("n")
        if ref.cell.get("value") is not None:
            q |= {"n", "k"}
        return q

    def displayed(self) -> set[int]:
        if self._shown is None:
            self._shown = {id(st) for st in self.st.by_key.values()
                           if any(q in self.shown_quantities(ref) for ref, q in st.refs)}
        return self._shown

    def exempt(self, st: Statement) -> bool:
        return any(ref.exempt for ref, _q in st.refs)

    def cost(self, st: Statement) -> tuple[int, int, tuple[int, ...]]:
        """Withhold cheap statements first: those only published in low-priority runs, then small ones."""
        shown = [ref for ref, q in st.refs if q in self.shown_quantities(ref)]
        return (max((self.priority.get(id(ref), 1) for ref in shown), default=0), st.value, st.members)

    def hide(self, st: Statement) -> None:
        for ref, _q in st.refs:
            if not ref.exempt and not self.hidden(ref):
                ref.cell.clear()
                ref.cell.update(self.engine.suppressed_cell())
        self._shown = None

    def candidates(self, line: list[CellRef], quantity: str, shown: set[int]) -> list[Statement]:
        out = []
        for ref in line:
            st = self.st.of_ref[id(ref)].get(quantity)
            if st is not None and id(st) in shown and st.value > 0 and not self.exempt(st):
                out.append(st)
        return sorted(out, key=self.cost)

    def line_hidden(self, line: list[CellRef], quantity: str, shown: set[int]) -> list[Statement]:
        seen: dict[int, Statement] = {}
        for ref in line:
            st = self.st.of_ref[id(ref)].get(quantity)
            if st is not None and st.value > 0 and id(st) not in shown:
                seen[id(st)] = st
        return list(seen.values())

    # -- rules
    def line_rule(self) -> bool:
        """Withhold a second cell in every line that has exactly one withheld count."""
        changed = False
        for line in self.lines.values():
            for quantity in ("n", "k"):
                shown = self.displayed()
                if len(self.line_hidden(line, quantity, shown)) == 1:
                    cands = self.candidates(line, quantity, shown)
                    if cands:
                        self.hide(cands[0])
                        changed = True
        return changed

    def audit(self) -> tuple[list[tuple[str, Any]], dict[str, dict[str, int]]]:
        shown = self.displayed()
        small = [st for st in self.st.by_key.values() if 0 < st.value < self.min_cell]
        for st in small:
            if id(st) not in shown:
                continue
            showing = [ref for ref, q in st.refs if q in self.shown_quantities(ref)]
            if any(not ref.exempt for ref in showing):  # primary suppression makes this unreachable
                raise AnalyticsError("disclosure_audit_failed",
                                     "A small count is shown by a non-accounting cell.")
            # Only accounting cells show it: the count is public by design (policy.yml ->
            # disclosure.accounting). Other cells over the same entities still withhold their
            # values (e.g. a whole-definition median of 8 rows), but the count is not a target.
        protected = [st for st in small if id(st) not in shown]
        line_sums: list[tuple[tuple[Any, ...], str, list[Statement]]] = []
        for key, line in self.lines.items():
            for quantity in ("n", "k"):
                hid = self.line_hidden(line, quantity, shown)
                if len(hid) >= 2 and 0 < sum(s.value for s in hid) < self.min_cell:
                    line_sums.append((key, quantity, hid))

        violations: list[tuple[str, Any]] = []
        sizes: dict[str, dict[str, int]] = {}
        for universe in sorted({st.universe for st in self.st.by_key.values()}):
            relevant = {id(st) for st in protected} | {id(s) for _k, _q, hid in line_sums for s in hid}
            stmts = [st for st in self.st.by_key.values()
                     if st.universe == universe and (id(st) in shown or id(st) in relevant)]
            index = {id(st): i for i, st in enumerate(stmts)}
            sig: dict[int, list[int]] = defaultdict(list)
            for i, st in enumerate(stmts):
                for e in st.members:
                    sig[e].append(i)
            atoms = sorted({tuple(v) for v in sig.values()})
            a = np.zeros((len(stmts), len(atoms)), dtype=np.int64)
            for j, s in enumerate(atoms):
                for i in s:
                    a[i, j] += 1
            d_rows = [index[id(st)] for st in stmts if id(st) in shown]
            targets: list[tuple[str, Any, np.ndarray]] = []
            for st in protected:
                if st.universe == universe:
                    targets.append(("cell", st, a[index[id(st)]]))
            for key, quantity, hid in line_sums:
                if hid[0].universe == universe:
                    targets.append(("line", (key, quantity, hid),
                                    sum(a[index[id(s)]] for s in hid)))
            # Targets already implied by whole-definition accounting counts alone are public by
            # design (policy.yml -> disclosure.accounting); no withholding elsewhere can hide them.
            e_rows = [index[id(st)] for st in stmts if id(st) in shown and self.exempt(st)]
            accounted = 0
            if targets and e_rows:
                implied = in_row_space(a[e_rows], np.vstack([t[2] for t in targets]))
                accounted = int(implied.sum())
                targets = [t for t, hit in zip(targets, implied, strict=True) if not hit]
            sizes[universe] = {"atoms": len(atoms), "shown_counts": len(d_rows),
                               "withheld_small_counts": sum(1 for t in targets if t[0] == "cell"),
                               "implied_by_accounting": accounted}
            if not targets:
                continue
            # A universe whose shown counts and targets are unchanged since a clean audit stays clean.
            state = (frozenset(id(stmts[i]) for i in d_rows),
                     frozenset(id(t[1]) if t[0] == "cell" else (t[1][0], t[1][1]) for t in targets))
            if self._clean.get(universe) == state:
                continue
            dmat = a[d_rows]
            leaks = in_row_space(dmat, np.vstack([t[2] for t in targets]))
            for (kind, info, vec), leak in zip(targets, leaks, strict=True):
                if leak:
                    violations.append((kind, (info, dmat, [stmts[i] for i in d_rows], vec)))
            if not leaks.any():
                self._clean[universe] = state
        return violations, sizes

    def remedy(self, violations: list[tuple[str, Any]]) -> None:
        shown = self.displayed()
        for kind, (info, dmat, d_stmts, vec) in violations:
            if kind == "line":
                key, quantity, _hid = info
                cands = self.candidates(self.lines[key], quantity, shown)
                if cands:
                    self.hide(cands[0])
                    shown = self.displayed()
                    continue
            y = combination(dmat, vec)
            used = [st for st, coef in zip(d_stmts, y, strict=True) if abs(coef) > 1e-6 and st.value > 0]
            cands = [st for st in used if id(st) in shown and not self.exempt(st)]
            if cands:
                self.hide(min(cands, key=self.cost))
                shown = self.displayed()
            elif used and all(self.exempt(st) for st in used):
                raise AnalyticsError(
                    "disclosure_audit_failed",
                    "A withheld count is derivable from published accounting counts alone.",
                    {"metrics": sorted({r.metric.key for r, _q in (info.refs if kind == "cell" else [])})})
            # else: an earlier remedy of this round already removed this derivation; re-audit.

    def run(self, max_rounds: int) -> AuditReport:
        report = AuditReport(cells=len(self.refs), statements=len(self.st.by_key))
        report.primary = sum(1 for r in self.refs if self.hidden(r))
        for rnd in range(1, max_rounds + 1):
            report.rounds = rnd
            if self.line_rule():
                continue
            violations, sizes = self.audit()
            report.universes = sizes
            if not violations:
                report.complementary = sum(1 for r in self.refs if self.hidden(r)) - report.primary
                return report
            self.remedy(violations)
        raise AnalyticsError("disclosure_audit_failed",
                             f"Complementary suppression did not converge in {max_rounds} rounds.")


def protect(engine: AnalyticsEngine, runs: list[QueryRun]) -> AuditReport:
    """Apply complementary suppression to public runs (in place) and audit them as one unit."""
    seen: dict[int, CellRef] = {}
    priority: dict[int, int] = {}
    for run in runs:
        if run.vr.request.audience != "public":
            raise AnalyticsError("invalid_request", "Only public runs are disclosure-protected.")
        for ref in run.refs:
            seen.setdefault(id(ref), ref)
            priority[id(ref)] = max(priority.get(id(ref), 0), run.priority)
    refs = list(seen.values())
    if not refs:
        return AuditReport()
    rounds = int(engine.registry.policy["disclosure"].get("audit", {}).get("max_rounds", 400))
    return _Protector(engine, refs, priority).run(rounds)
