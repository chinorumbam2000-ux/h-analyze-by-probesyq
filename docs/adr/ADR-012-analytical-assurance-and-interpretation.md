# ADR-012: Analytical assurance and governed executive interpretation (Phase 9)

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-23 |
| Statistical contract | version 1.0.0 (`analytics/assurance/statistical-contract.yml`) |
| Builds on | ADR-006 (one interval engine), ADR-007 (governed metrics), ADR-008 (disclosure control), ADR-009 (static delivery), ADR-010 (Ask H-Analyze), ADR-011 (Healthcare Data Workspace) |

## Context

By Phase 8, H-Analyze computed the same healthcare workflow statistics in two pipelines:

- the **published pipeline**: Python, dbt and the governed DuckDB engine (`src/h_analyze/analytics/engine.py`), exported to a disclosure-audited static snapshot;
- the **workspace pipeline**: TypeScript and DuckDB-Wasm in the visitor's browser (`web/src/workspace/`).

Both had unit tests and pinned regression values. Neither was checked against an implementation that did not share its code, its SQL or its database engine. A reader also had no consistent, evidence-based way to turn a chart into a statement suitable for an operational review.

Phase 9 sets one standard for every displayed figure:

> **Every displayed analytical result must be reproducible from the eligible underlying observations and independently verifiable.**

## Decisions

1. **A machine-readable statistical contract.** `analytics/assurance/statistical-contract.yml` (version 1.0.0) defines every displayed calculation for both pipelines. It covers:
   - eligibility, null handling, quantiles (continuous interpolation, Hyndman & Fan type 7, equal to DuckDB `quantile_cont`), means, totals, shares, target status, stage contribution over complete paths, ranking ties and percentage differences (undefined against a zero reference);
   - display minimums, precision, the comparison tolerance (absolute 1e-6, relative 1e-9; counts exact);
   - the data-reliability rules and the interpretation thresholds.

   The TypeScript constants (`web/src/interpret/contract.ts`), the reference implementation and the governed registry are tested against it, so they cannot drift.
2. **An independent reference implementation.** `tests/reference_analytics/oracle.py` uses the Python standard library only: no DuckDB, no SQL, no dbt and no import from `src/h_analyze`. It recomputes every statistic from raw observations, using exact rational arithmetic where it matters (`fractions.Fraction`). `workspace_model.py` re-implements the workspace's row rules from the contract text, not from the TypeScript.
3. **Three-way validation.** The reference, the published engine and the workspace engine are compared on:
   - the fixture and open-demo warehouses (published), detail rows read independently;
   - two hand-derived golden files (lab and ED), with expected values stored separately from the code (`analytics/assurance/golden/`);
   - the golden files as CSV, XLSX and Parquet, which must give identical results;
   - 60 seeded randomized datasets in CI (600 in the optional stress run), generated with edge cases: empty and single-row groups, ties, zero and extreme durations, missing, unreadable and reversed timestamps, duplicates, blank groups;
   - invariants: ordering of quantiles, count reconciliation, stage shares summing to 1, filters partitioning the total.
4. **One result object behind every surface.** A chart, its table, a chart-click filter, the filter bar, "Interpret this chart", the Executive Summary and Ask H-Analyze all read the same governed result. Tests check that they state the same values.
5. **A build artifact, not a claim.** CI writes `analytical_assurance.json` from the test outputs. It records the contract version, calculations tested, engines compared, fixtures, randomized datasets, comparisons, failures, the largest numeric difference per metric family, invariants and the commit. The Pages build fails, and nothing is deployed, if any comparison fails.

   Public wording is limited to "Calculation verification: Passed" and "Analytical checks: Passed". H-Analyze never says "certified accurate", "100% accurate" or "clinically validated".
6. **Data reliability, not statistical confidence.** Each analysis gets one of three documented levels, Strong, Moderate or Limited, from fixed thresholds:
   - eligible records;
   - exclusion rate;
   - missing-timestamp, duplicate and chronology-error rates;
   - unresolved mapping questions.

   The level is the lowest any rule gives. It describes the completeness and consistency of the records. It is not a confidence interval and is never called "statistical confidence".
7. **Governed executive interpretation without a language model.** Interpretations are produced by deterministic rules (`web/src/interpret/engine.ts`) from the figures in the governed result.
   - Each statement carries its evidence: the query id, metric and group of every number it states. Tests re-derive every number from the result.
   - Words come from fixed templates and thresholds in the contract: "similar" below a 5% relative difference, "higher"/"lower" otherwise, and "largest observed difference".
   - Causal and hedging words are forbidden, for example "significant", "causes", "because", "probably".
   - Decision considerations are limited to investigate, compare, monitor, validate and review actions. They never prescribe staffing, clinical or treatment changes.
   - No external language model or service is called. Interpretation reads only aggregated results, never rows. On the public site it reads only the disclosure-controlled snapshot, so withheld values cannot be stated or inferred.
8. **An Executive Summary selected by rule.** The workspace's My Analysis opens with 3–5 findings chosen in a fixed, documented order, not by how striking they are:
   - headline;
   - largest group difference of at least 10%;
   - largest stage share with at least 20 complete paths;
   - user-provided target;
   - material data-quality issue;
   - long upper tail.

   A print-friendly view contains aggregates, findings, considerations, data quality, limitations and provenance. It contains no rows and no file name, and shows a period only when the dates were confirmed as real calendar dates.
9. **Methodology changes are explicit.** Changing a definition in the contract requires:
   - an ADR or an amendment to this one;
   - a new `contract_version`;
   - updated golden expectations and pinned values;
   - an impact note in `docs/assurance.md`.

## Consequences

- Every figure on the site is covered by a reproducible, independent check. The proof panel shows the real numbers of the build that produced it.
- Parquet support in the workspace was found to be broken by the format-equivalence tests: DuckDB-Wasm's Parquet extension is not bundled, and extension loading is switched off by policy. Parquet is now decoded in JavaScript (hyparquet, in a module worker) and registered like CSV.
- The interpretation layer adds no data access. It cannot reach detail rows, suppressed cells or anything outside the governed result.
- The thresholds are policy choices, documented and versioned. They are not statistical tests.

## Alternatives considered

- **Re-running the production SQL from Python as the "reference".** Rejected: it would test DuckDB against itself.
- **An LLM-written narrative.** Rejected: it is not reproducible and cannot be traced to evidence. It would also risk inferring withheld values or implying causation.
- **Statistical significance tests between groups.** Rejected for this phase: the data are observational operational extracts, and a p-value would invite causal reading. Differences are described, with n, and labelled as associations.
