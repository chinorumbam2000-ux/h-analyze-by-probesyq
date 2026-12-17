# ADR-001: Dataset strategy

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-17 |
| Phase | 2 (records the Phase 1 decision) |
| Supersedes | Master Blueprint §14 ("no dataset selected") |
| Evidence | [dataset-selection.md](../dataset-selection.md) §3–§7 |

## Context

Phase 1 scored eleven candidates against the blueprint's §14.1 gates. Only the MIMIC family links ED flow to laboratory results with real, event-level timestamps. The open MIMIC demos (ODbL-1.0) can be rebuilt by anyone, but they are small: 222 ED stays and 11,122 lab specimens from 100 patients. The full credentialed releases are large, but they may not be shared or published at row level (PhysioNet Credentialed Health Data Use Agreement 1.5.0, clause 3).

## Decision

1. **Public / recruiter build: open demos only.**
   - MIMIC-IV-ED Demo v2.2 (doi:10.13026/jzz5-vs76)
   - MIMIC-IV Clinical Database Demo v2.2 (doi:10.13026/dp1f-ex47)

   Both are downloaded from PhysioNet's official open URLs and verified against SHA-256 values pinned in [`data/source_manifest.yml`](../../data/source_manifest.yml).
2. **Later large-scale analysis: credentialed full data, locally only.**
   - MIMIC-IV-ED v2.2 (doi:10.13026/5ntk-km72)
   - MIMIC-IV v3.1 (doi:10.13026/kpb9-mt58)

   These are used only after the builder holds PhysioNet credentialed access and has signed the DUA. H-Analyze code never downloads them. Results leave the machine only as disclosure-controlled aggregates (ADR-004).
3. **One transformation architecture for both.** The same dbt project, models and tests run on every tier. Only the DuckDB file and the dbt target change. Every analytical row carries `data_tier` (`open_demo`, `synthetic_fixture`, later `credentialed_full`), so downstream layers can apply the right disclosure rules. Staging is the only layer allowed to absorb schema differences between demo v2.2 and full v3.1.
4. **Credentialed data never enters GitHub, CI or public hosting**, in any form: raw, staged, DuckDB, Parquet, logs, screenshots or notebooks.
5. **Fallback:** if credentialing is delayed or denied, the MVP ships on the demos alone. Every view is labelled "100-patient open demo: illustrative, not statistically representative".

## Consequences

- The public demo is statistically small. P90 by segment will often fall below the small-n threshold. This is accepted and labelled, not hidden.
- Phase 2 defines only the `demo` and `fixtures` dbt targets. A `full` target is added only once access exists. It must point outside the repository and outside cloud-synced folders, and v3.1 must first pass a schema check against the v2.2 demo.
- MC-MED (a richer set of ED stage timestamps) and NHAMCS (a national ED benchmark) stay as Phase 8 candidates.

## Enforcement

- `data/source_manifest.yml` lists downloadable files **only** for `access: open` datasets. The loader rejects credentialed entries that list files (`tests/test_manifest.py`).
- `h-analyze download` refuses any credentialed dataset (`tests/test_acquire.py`).
- The `data_tier()` macro fails compilation for any target other than `demo` or `fixtures`.
