# Analytical assurance

How H-Analyze verifies that every displayed figure is correct (ADR-012). Statistical contract version **1.0.0**.

> **Standard.** Every displayed analytical result must be reproducible from the eligible underlying observations and independently verifiable.

Contents:
- [What is verified](#what-is-verified)
- [The statistical contract](#the-statistical-contract)
- [The independent reference implementation](#the-independent-reference-implementation)
- [Golden files](#golden-files)
- [Format equivalence](#format-equivalence)
- [Randomized differential tests](#randomized-differential-tests)
- [Invariants](#invariants)
- [Cross-surface consistency](#cross-surface-consistency)
- [The assurance artifact](#the-assurance-artifact)
- [Data reliability framework](#data-reliability-framework)
- [Changing a methodology](#changing-a-methodology)
- [Running it locally](#running-it-locally)

## What is verified

There are three implementations, and each engine is compared with the reference:

| Implementation | Code | Engine | Compared on |
|---|---|---|---|
| Reference | `tests/reference_analytics/oracle.py`, `workspace_model.py` | Python standard library only | — |
| Published | `src/h_analyze/analytics/engine.py` | DuckDB (dbt-built warehouse) | fixture warehouse (every CI run), open MIMIC-IV demo warehouse (CI and Pages) |
| Workspace | `web/src/workspace/analytics.ts`, `model.ts` | DuckDB-Wasm 1.32.0 | golden lab and ED files, their CSV/XLSX/Parquet copies, seeded randomized datasets |

The calculation families are:
- counts;
- quantiles (median, P10, P25, P75, P90);
- means;
- minimum and maximum;
- totals;
- shares and rates;
- target status;
- stage means, totals and contribution.

The comparison tolerance is absolute 1 × 10⁻⁶ or relative 1 × 10⁻⁹; counts must match exactly. The published JSON rounds to 6 decimals, which is the largest representation difference an engine may show.

## The statistical contract

`analytics/assurance/statistical-contract.yml` is the single definition of every calculation, read by tests in Python and TypeScript.

- **Eligibility.** An observation counts only when its start and end are present, readable and in order (end ≥ start).
  - Missing, unreadable and negative durations are excluded with a reason code; they are never imputed or set to zero.
  - Zero and extreme durations are kept and flagged for review.
- **Quantiles.** Continuous linear interpolation, Hyndman & Fan type 7:
  - sort the n eligible values x₀ … xₙ₋₁; h = p × (n − 1), j = ⌊h⌋, g = h − j;
  - Q(p) = xⱼ + g × (xⱼ₊₁ − xⱼ).

  This equals DuckDB `quantile_cont`. The median of an even n is the mean of the two middle values. Medians and percentiles are never averaged, summed or re-medianed across groups. `quantile_disc` and nearest-rank conventions are not used anywhere.
- **Stage contribution.** A stage's share is its total over complete paths divided by all complete-path time, so the shares of a path sum to 1.
  - Means and totals decompose across stages; medians do not, so contribution is never computed from medians.
  - A bottleneck is named only with at least 20 complete paths.
- **Display minimums.**
  - 10 records for medians, means, P25, P75 and target shares; 30 for P10 and P90.
  - Below the minimum, the public site withholds the value. The workspace shows it with the unstable mark "†" and leaves it out of interpretation rankings.
- **Ranking and differences.**
  - Ties are ordered by larger n, then label.
  - Percentage difference is (a − b) / b × 100, and is not stated when b = 0.
  - "Not recorded" and catch-all groups are counted but never ranked, compared or named.

## The independent reference implementation

`tests/reference_analytics/oracle.py` is written from the contract, not from either engine:
- no DuckDB, no SQL, no dbt and no import from `src/h_analyze`;
- quantiles, means and shares use exact rational arithmetic (`fractions.Fraction`) before conversion to float.

`workspace_model.py` re-implements, from the contract text, the workspace's row rules: duplicates, conflicting duplicates, status precedence, flags, the extreme-duration fence and stage paths.

For the published pipeline, `published.py` reads the warehouse's detail rows with a plain query and hands the raw observations to the oracle. It then compares the oracle's results with the governed engine's answers to 176 governed requests (fixtures and demo). The engine's SQL is never reused.

## Golden files

`data/fixtures/synthetic/assurance/{lab,ed}_golden.csv` are small synthetic files with every edge case:
- missing identifier;
- exact and conflicting duplicates;
- missing, unreadable ("pending") and reversed timestamps;
- zero and multi-day durations;
- blank groups;
- an incomplete workflow path.

Their expected values are stored separately in `analytics/assurance/golden/*.expected.json` and were derived by hand. The derivations are in [`analytics/assurance/golden/README.md`](../analytics/assurance/golden/README.md). The reference, the published-style statistics and the workspace engine must all reproduce them exactly.

## Format equivalence

Each golden file is loaded through the real workspace pipeline as CSV, XLSX and Parquet; the ED file is also loaded as typed Parquet with native timestamps. The quality accounting, statistics, groups and stages must be identical across formats.

These tests found a defect. Parquet files could not be analysed, because DuckDB-Wasm's Parquet extension is not bundled and extension loading is switched off by the workspace's security policy. Parquet is now decoded in JavaScript (hyparquet, in a module worker) and registered with the engine like CSV.

## Randomized differential tests

`tests/reference_analytics/vectors.py` generates 60 seeded datasets (base seed 20261223), lab and ED, with skewed durations and injected edge cases. It writes each dataset with the reference implementation's expected results.

`web/tests/unit/workspace/assurance.differential.test.ts` loads every dataset through the workspace engine and compares:
- row accounting;
- every statistic, overall and per group;
- target status;
- stages;
- filters;
- the interpretation facts and evidence.

A failure names the dataset, seed, metric, group, both values and the difference.

The stress run uses 600 datasets (about 101,000 rows) and is not part of CI. It runs before a release:

```sh
uv run python tests/reference_analytics/vectors.py --stress
cd web && npx vitest run tests/unit/workspace/assurance.differential.test.ts
```

## Invariants

Checked on every dataset:
- P10 ≤ P25 ≤ median ≤ P75 ≤ P90, all within [min, max];
- ready + flagged + excluded = source rows;
- group counts sum to the total;
- the groups of a filter partition the whole;
- the stage shares of complete paths sum to 1;
- within-target shares lie in [0, 1];
- every reliability level follows from its inputs.

## Cross-surface consistency

All of the following read the same governed result object:
- a chart and its table view;
- a chart-click filter and the filter bar;
- "Interpret this chart";
- the Executive Summary;
- Ask H-Analyze.

Unit tests trace every number in an interpretation back to a cell of that result. Browser tests check that a chart click, the filter, the summary scope and an Ask answer state the same values.

## The assurance artifact

CI writes `analytical_assurance.json` with `tests/reference_analytics/report.py`. Pages publishes it at `data/analytical_assurance.json`. It contains:
- the status and public wording;
- the contract version and the commit;
- the calculations tested and the quantile definition;
- the engines compared, the fixtures and format-equivalence checks, and the randomized datasets;
- the comparisons, the failures, and the largest numeric difference per metric family and per engine;
- the tolerance, invariants and interpretation checks.

The report exits with an error, and Pages deploys nothing, if any comparison fails or any input is missing.

**Public wording.** The only public wording is:
- "Calculation verification: Passed"
- "Analytical checks: Passed"

H-Analyze never claims to be certified accurate, 100% accurate or clinically validated.

When the build's artifact passed, each page shows one indicator, "Analytical checks passed ✓". Its tooltip states the scope and the comparison count, and its wording is fixed. A chart's *Details and limitations* says "Calculation covered by the cross-engine analytical assurance tests" only when every metric of that chart is in the verified set. A per-chart badge was used until v0.7.0 and removed in the executive presentation pass ([executive-presentation.md](executive-presentation.md)), because it repeated the same statement on every card.

## Data reliability framework

Data reliability describes the completeness and consistency of the records behind a figure. It is not statistical confidence and is never called that.

| Input | Moderate from | Limited from |
|---|---|---|
| Eligible records | below 100 | below 30 |
| Exclusion rate | 10% | 30% |
| Missing-timestamp rate | 10% | 30% |
| Duplicate rate | 2% | 10% |
| Chronology-error rate | 2% | 10% |
| Unresolved mapping questions | — | 1 |

**How the level is set.**
- The level is the lowest any rule gives.
- Inputs a pipeline cannot assess are shown as "not assessed" and do not lower it. The public pipeline assesses eligible records and exclusion rate.
- A group's own level is Limited below 10 records and Moderate below 30, never higher than its dataset's level.

Example tooltip: "Strong — 2,841 eligible workflows, 2.1% excluded, no unresolved mapping issues."

## Changing a methodology

A change to any definition in the contract is a methodology change. In the same commit it requires:
1. an ADR, or an amendment to ADR-012, stating the change and why;
2. a new `contract_version` in the contract, `web/src/interpret/contract.ts`, ADR-012 and this file;
3. explicit updates of the golden expectations and the pinned regression values, with the new hand derivation;
4. an impact note below: which figures change, by how much, and for which pipeline.

### Impact notes

| Version | Change | Impact |
|---|---|---|
| 1.0.0 | Initial contract (Phase 9). | None: it documents the existing methodology. Parquet decoding in the workspace was repaired; CSV and XLSX results are unchanged. |
| 1.0.0 | Engine conformance fix found by the 600-dataset stress run, with no contract change. | A workspace filter on a category whose records are all ineligible now reports a count of 0, where it previously showed "–". All other statistics of such a group stay empty, as the contract requires. |

## Running it locally

```sh
uv run python tests/reference_analytics/vectors.py            # 60 seeded datasets
uv run pytest tests/test_reference_oracle.py tests/test_assurance_published.py tests/test_assurance_contract.py
cd web && npx vitest run tests/unit/workspace tests/unit/interpret && cd ..
uv run python tests/reference_analytics/report.py --out generated/assurance/analytical_assurance.json
```
