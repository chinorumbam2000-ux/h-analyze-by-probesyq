# ADR-004: Data handling and public demo policy

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-17 |
| Amends | Master Blueprint §11.5 (privacy), §19 (data leakage); corrects dataset-selection v1.0 §7.1 and §9 |
| Detail | [data-policy.md](../data-policy.md) |

## Context

H-Analyze must be publicly reviewable: open code, a live demo and published findings. It will later process credentialed data governed by the PhysioNet Credentialed Health Data Use Agreement 1.5.0. Clauses verified 2026-12-17:

- **Clause 1:** no attempt to identify individuals.
- **Clause 2:** "exercise all reasonable and prudent care to avoid disclosure of the identity of any individual or institution" in publications.
- **Clause 3:** "I will not share access to PhysioNet restricted data with anyone else."
- **Clause 4:** maintain physical and electronic security.
- **Clause 9:** "If I openly disseminate my results, I will also contribute the code used to produce those results to a repository that is open to the research community."

The DUA has **no** small-cell or aggregate-reporting clause. The open demos are ODbL-1.0. ODbL §4.3 requires a notice on publicly used produced works.

## Decision

1. **Open demo data supports the public demonstration.** It is re-acquired from PhysioNet and checksum-verified on every build. Source files are not committed, even though ODbL would allow it. Fetching keeps provenance clean and keeps share-alike obligations off the repository.
2. **Credentialed data stays local and secure.**
   - It is held only by the credentialed builder.
   - It lives on an encrypted local disk outside this repository and outside cloud-synced folders. This repository sits in OneDrive, so it is not a valid location.
3. **Raw credentialed rows never enter** Git, CI, public hosting, shared drives, issue trackers or third-party services. That includes derived row-level extracts: staged tables, DuckDB or Parquet files, logs, notebooks with outputs, and screenshots.
4. **Synthetic fixtures may be committed.** They are hand-written, use identifiers below 1,000,000 (real MIMIC IDs are 8-digit) and dates in 2001. They contain no copied MIMIC rows (`data/fixtures/synthetic/README.md`).
5. **Public outputs from credentialed data must be aggregated and disclosure-controlled.**
   - No row-level data, case timelines or rare-category combinations.
   - Aggregate cells with **n < 11 are suppressed**.
   - Percentiles additionally follow the analytical small-n rules (median n ≥ 10, P90 n ≥ 30).
   - **The n < 11 threshold is an H-Analyze project policy.** No authoritative source read requires that number. It is adopted as a conservative implementation of DUA clause 2 and can only be tightened, not relaxed, without a new ADR.
6. **Code publication is a project decision.** H-Analyze code is public for reproducibility and recruiter review. Separately, once credentialed results are openly disseminated, DUA clause 9 requires the code behind them to be in an open repository. Public code also satisfies that. *Correction:* dataset-selection v1.0 implied that clause 9 is why all code is public. It is not: clause 9 applies only to openly disseminated results from restricted data.
7. **Attribution.** Every public view of demo-derived data carries the ODbL §4.3 notice: "Contains information from MIMIC-IV-ED Demo and MIMIC-IV Clinical Database Demo, which is made available here under the Open Database License (ODbL)", with links. Dataset DOIs are cited in the README and `NOTICE.md`.

## AI / LLM data rule (architecture constraint, recorded now; AI is built in Phase 6)

PhysioNet's current guidance ("Use of MIMIC Data with Large Language Models and Online Services", 2025-09-24) says:

- "MIMIC data must not be stored or retained by third-party LLM services".
- Locally deployed LLMs are "strongly recommended".
- Cloud services must be verified for zero retention, no training use and no human review.
- "If a service's data handling practices are unclear or cannot be fully verified, do not use the service."

H-Analyze therefore adopts these rules:

1. **Credentialed MIMIC rows are never sent to any external LLM API.**
2. The AI layer operates only on **approved aggregate query results, governed metrics and safe analytical summaries** returned by the metric layer's tools. It never operates on raw or row-level records, and never generates free-form SQL against credentialed tables.
3. **Public recruiter demo:** the AI experience runs on the approved **open-demo** analytical layer only.
4. **Credentialed tier:** AI is disabled by default. Enabling it, even on aggregates, requires a new ADR that documents a configuration meeting the 2025 guidance (preferably a local model).
5. The `data_tier` column on every analytical row is what the future AI tool layer uses to refuse credentialed inputs.

## Enforcement (additional safeguards, not guarantees)

- `.gitignore` excludes data folders, data file types, DuckDB files, env and secret files.
- `h-analyze check-leaks` runs in CI and as a test (`tests/test_leakguard.py`). It blocks:
  - committed data, database and archive files;
  - delimited files outside seeds and synthetic fixtures;
  - files named like MIMIC tables;
  - credentialed-looking paths;
  - env and credential files;
  - files over 1 MB;
  - fixture IDs in real MIMIC ranges.
- No dbt target or loader for credentialed data exists in Phase 2.
