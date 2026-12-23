# Data policy: open vs credentialed data

Decision record: [ADR-004](adr/ADR-004-data-handling-and-public-demo-policy.md). Rule of thumb: **if in doubt, do not publish.**

## Data tiers

| | Open demo | Synthetic fixtures | Credentialed full data |
|---|---|---|---|
| Datasets | MIMIC-IV-ED Demo v2.2, MIMIC-IV Clinical Database Demo v2.2 | Hand-written CSVs in `data/fixtures/synthetic/` | MIMIC-IV-ED v2.2, MIMIC-IV v3.1 |
| Licence | ODbL-1.0 | Project files | PhysioNet Credentialed Health Data License 1.5.0 + DUA 1.5.0 |
| How obtained | `h-analyze download` (official PhysioNet URLs, SHA-256 verified) | In the repo | Manually, by the credentialed builder only. **Never downloaded by H-Analyze code** |
| Stored | `data/raw/` (gitignored) | Committed | Encrypted local disk, **outside this repo and outside OneDrive or any synced folder** |
| In Git | No (re-acquired every build) | Yes | **Never** |
| In CI | Yes (downloaded in the `open-demo` job) | Yes | **Never** |
| Public hosting | The derived demo warehouse and dashboard (later), with ODbL notice | n/a | **Never at row level.** Disclosure-controlled aggregates only |
| Sent to an LLM | Nothing: Ask H-Analyze (Phase 6) uses no model. A future model may receive only public evidence objects (ADR-010) | n/a | **Never as rows.** Aggregates only after a new ADR (see below) |
| `data_tier` value | `open_demo` | `synthetic_fixture` | `credentialed_full` (future) |

## Rules for credentialed data

1. Only the credentialed builder accesses it (DUA clause 3). It is not shared, and it is not reachable from shared drives, cloud sync, containers published elsewhere, or CI.
2. Kept under physical and electronic security (DUA clause 4): an encrypted disk, a local DuckDB file outside the repo, and no copies in temp folders that sync.
3. No re-identification attempts and no linkage to outside individual-level data (DUA clause 1). Anything that looks identifying is reported to PhysioNet as clause 5 directs.
4. Nothing derived at row level leaves the machine: staged tables, extracts, Parquet, notebook outputs, screenshots, logs or error messages that contain rows.
5. **Publishing results** (report, README numbers, figures):
   - aggregates only;
   - **cells with n < 11 suppressed** (H-Analyze project policy, see below);
   - no case-level drill-through and no rare-category combinations;
   - medians shown only when n ≥ 10, P90 only when n ≥ 30;
   - labelled "computed privately under the PhysioNet DUA; reproducible by credentialed users at tag vX".
6. **Code:** published openly. That is a project decision, and DUA clause 9 also requires it for openly disseminated results.

**Public analytical outputs (Phase 4).** The governed query engine applies the same rule mechanically for `audience: public`, and `h-analyze export-dashboard` always uses it ([analytical-api-contract.md §7](analytical-api-contract.md)):

- patient-derived cells with 1–10 records, and rates whose numerator is 1–10, are withheld (primary suppression); zero is shown;
- further cells are withheld until no withheld count can be derived from any combination of published numbers, checked exactly over everything published together (complementary suppression, [ADR-008](adr/ADR-008-public-disclosure-control.md));
- every withheld cell reads "Suppressed" and carries no number, so primary and complementary withholding look the same;
- whole-definition exclusion accounting (population, eligible, excluded, by reason) is shown exactly as pipeline accounting; any filter or patient-attribute breakdown of it is suppressed as usual;
- medians and means need n ≥ 10 and P90 needs n ≥ 30, otherwise the value is withheld ("n too small");
- in a public ranking, withheld rows follow the ranked rows in category order, so their position does not reveal their value;
- pipeline metadata (row counts of whole relations, test counts) is not suppressed;
- every result carries its tier label; the `credentialed_full` tier is never served publicly or exported;
- the snapshot contains no row identifiers, timestamps or clinical values: an independent scan (`h-analyze scan-public`) checks the snapshot and the built website, and the build fails on any finding;
- scope limitation: attributes of the records inside a published small accounting count (for example the single ED stay with a negative arrival-to-admission interval) are not protected by the audit. That is accepted for the open demo, whose rows are openly published; a credentialed publication would revisit it (ADR-008).

Internal developer queries are not suppressed: they show the value with its n and an "unstable" flag below the display minimum.

**About the n < 11 threshold.** It is an **H-Analyze project policy**: a conservative way to meet DUA clause 2 ("avoid disclosure of the identity of any individual"). The DUA has no small-cell clause, and no authoritative source read in Phases 1–2 sets a number. The threshold may be tightened, but not relaxed without a new ADR.

## Users' own files (Healthcare Data Workspace)

[ADR-011](adr/ADR-011-local-healthcare-data-workspace.md), [workspace.md](workspace.md#privacy).

- A file selected in **Analyze Your Data** is processed locally in the visitor's browser (DuckDB-Wasm) and is **not uploaded by H-Analyze**. It is never sent to GitHub, GitHub Pages, PhysioNet, an AI service or any other external service. The built site's Content-Security-Policy restricts connections to its own origin.
- Nothing from the file is persisted. There is no localStorage, sessionStorage, IndexedDB or cookie use. A refresh or *Clear workspace* releases it.
- Columns that look like personal information are detected conservatively, hidden and excluded. Detection is not guaranteed.
- The public application is intended for analytical evaluation. Users are told not to use identifiable patient information or protected health information unless their environment has been reviewed and approved for that use. H-Analyze makes no HIPAA or similar compliance claim.
- Workspace results are the user's own and are not disclosure-controlled for publication. Small groups are marked unstable, not withheld. Downloads contain aggregates and the mapping, never rows.
- Repository fixtures for the workspace are synthetic and generated (`data/fixtures/synthetic/workspace/`).

## AI / LLM rule

PhysioNet's current guidance (2025-09-24) requires zero data retention by third-party LLM services and strongly recommends local LLMs. Therefore:

- **Credentialed MIMIC rows are never sent to any external LLM API.**
- **Ask H-Analyze (Phase 6, [ADR-010](adr/ADR-010-ask-h-analyze.md)) sends nothing to any model.** It is a deterministic question layer in the browser. It reads only the published open-demo snapshot: the intent registry and evidence objects that the export takes from the same disclosure-protected results as the dashboard. It has no access to rows, writes no SQL, stores no conversation (memory only, cleared on refresh) and needs no key or server.
- Ask H-Analyze cannot reveal a withheld cell. A withheld or empty cell yields no evidence object, only its label and public status. Withheld groups are never ranked. The public-safety scan cross-checks every evidence object against a shown published cell.
- A future AI layer may work only on **approved aggregate query results, governed metrics and safe analytical summaries**, behind a server that holds any key, with its output validated against the intent registry. It has no access to raw tables and does not generate free-form SQL against credentialed data.
- The public application's question layer runs on the **open-demo** analytical layer only. Its **My data** context (ADR-011) answers from a visitor's own file, in that visitor's browser, with the same deterministic method; nothing is sent to any model.
- AI on any credentialed-tier output is disabled until an ADR documents a configuration that meets the guidance.

## Attribution (ODbL §4.3)

Every public view built from the demos must carry a notice such as:

> Contains information from [MIMIC-IV-ED Demo](https://doi.org/10.13026/jzz5-vs76) and [MIMIC-IV Clinical Database Demo](https://doi.org/10.13026/dp1f-ex47), which is made available here under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/).

Citations for every dataset are in [`data/source_manifest.yml`](../data/source_manifest.yml) and [`NOTICE.md`](../NOTICE.md).

## Safeguards (additional, not guarantees)

- **`.gitignore`** excludes data folders, data file types (`*.csv` except seeds and synthetic fixtures, `*.gz`, `*.parquet`…), DuckDB files, notebooks, env and secret files.
- **`h-analyze check-leaks`** runs in CI and in pytest. It blocks:
  - files under `data/raw`, `data/external`, `data/credentialed`, `warehouse` or `generated` (public snapshots are generated artefacts, not committed);
  - database, archive and binary data types;
  - delimited files outside seeds and fixtures;
  - files named like MIMIC tables;
  - credentialed-looking paths (`mimic-iv-ed/`, `mimiciv/`);
  - `.env*` and credential files;
  - files over 1 MB;
  - fixture IDs in real MIMIC ranges.
- No credentialed target or loader exists (Phases 2–4). Phases 3–4 used only the open demos and synthetic fixtures.
- Pipeline-status metadata (`raw_meta.dbt_node_results`, `raw_meta.relation_metrics`) holds node statuses and row counts only, never data rows.

These checks reduce risk. They **do not guarantee** that no sensitive data can be committed: a renamed or reformatted file could pass them. The builder remains responsible under the DUA.

## Before working with credentialed data (checklist)

- [ ] PhysioNet credentialed access granted, CITI training complete, DUAs signed for MIMIC-IV and MIMIC-IV-ED
- [ ] Encrypted local folder outside OneDrive and outside the repo
- [ ] `full` dbt target added (ADR) pointing there; schema check of v3.1 against the v2.2 demo
- [ ] Re-read the PhysioNet LLM guidance; confirm AI stays disabled for this tier
