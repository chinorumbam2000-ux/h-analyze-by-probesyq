# ADR-011: Healthcare Data Workspace: users' own workflow files, analysed locally in the browser (Phase 8)

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-23 |
| Builds on | ADR-002 (calendar semantics), ADR-003 (supported stages), ADR-004 (data handling), ADR-006 (one interval engine), ADR-007 (governed metrics), ADR-009 (static delivery), ADR-010 (Ask H-Analyze) |

## Context

Until Phase 8, every number in H-Analyze came from the published pipeline: open MIMIC-IV sample files, dbt, DuckDB, the governed metric registry and a disclosure-audited static snapshot. Visitors could explore that analysis but could not apply it to their own laboratory or emergency department data.

Phase 8 adds that ability under the same constraints as the rest of the product:

- free static hosting on GitHub Pages, with no login, no backend and no secrets;
- no upload of a user's file to H-Analyze, GitHub, PhysioNet, an AI service or any other external service;
- governed, explainable figures, with no free SQL and no external model;
- healthcare workflows only: laboratory turnaround and ED flow, not generic spreadsheets.

## Decisions

1. **Two execution modes, one set of rules.**
   - *Published analytics mode*: Python + dbt + DuckDB at build time, unchanged.
   - *Local workspace mode*: DuckDB-Wasm in a Web Worker in the visitor's browser.

   dbt does not run in the browser. The workspace re-implements, in a small TypeScript module set (`web/src/workspace/`), the parts of the published rules a user's file needs:
   - one interval engine with status codes (eligible, missing, unreadable, negative);
   - the exclusion and flag accounting;
   - `quantile_cont` medians and percentiles over each group's own detail records;
   - the display minimums (10 for medians and means, 30 for P10/P90);
   - the target-status rule.
2. **Local processing only.**
   - The file is read with the File API and registered in the in-browser engine. XLSX workbooks are converted to CSV text by SheetJS in its own module worker.
   - Nothing is written to localStorage, sessionStorage, IndexedDB or cookies. A refresh or **Clear workspace** terminates the engine and workers and forgets the file, mapping, results and the "My data" conversation.
   - A build-time Content-Security-Policy (`connect-src 'self'`) stops the page, its workers and the engine from contacting any other origin.
   - DuckDB extension auto-install and auto-load are switched off.
   - The engine's WebAssembly and workers are bundled with the site, so no CDN is used.
3. **Healthcare semantics before analysis.**
   - Suggestions come from column names and detected types only. Each column gets a suggested meaning and a confidence (high, medium or low), with a reason.
   - A timestamp whose name fits several events is never assigned silently. "result", "admit" and "discharge" are examples, and the user answers "What does this timestamp represent?".
   - Both date orders are offered when every value reads both ways.
   - Calendar trends are enabled only if the user confirms that the dates are real operational dates.
4. **Healthcare-only guard.** A file needs an identifier and at least two readable workflow timestamps that map to a supported workflow. Otherwise H-Analyze says it "could not identify enough healthcare workflow fields to build a supported analysis" and lists the requirements. Manual mapping is offered only when the timestamps exist under unrecognised names.
5. **Flag, explain and account.** Every source row ends up as ready, flagged or excluded against the primary measure, with reason codes and a reconciliation line. Measures carry their own exclusions.
   - Duplicates are judged on the workflow key. Exact repeats keep the first row; conflicting repeats are excluded.
   - Outliers are flagged with a log-scale IQR fence, never removed.
   - Conditional events, such as admission for discharged patients, count as not applicable rather than missing.
6. **A workspace metric registry, not free SQL.**
   - Measures are derived from the mapped timestamps: consecutive stages, end-to-end and named spans. One primary measure is chosen per workflow.
   - Queries are fixed templates with bound parameters. Dimension keys are validated identifiers, and filter values are always parameters.
   - Results use the published `Result` shape, so the existing cards, tables, charts and evidence panel render them unchanged.
7. **Targets: none by default.** The illustrative MIMIC targets are never applied to a user's file. A user may enter a target per measure, which is labelled **User-provided target** everywhere and is never called a benchmark.
8. **Sensitive fields.** Columns that look like personal information are detected conservatively, by name (name, MRN, SSN, address, phone, email, date of birth) and by value pattern (email, SSN, phone).
   - Such columns are hidden in previews and cannot be mapped. They are excluded from analytics, charts, tooltips and Ask H-Analyze.
   - Identifiers are masked in previews.
   - The UI says detection is not guaranteed and asks users not to use identifiable data unless the environment is approved for it.
9. **Ask H-Analyze, "My data".** A second, separate conversation context, labelled **Analysis: My uploaded data**, follows this path:
   1. the question maps to a controlled intent;
   2. the intent uses the workspace metric registry;
   3. an approved template query runs on local DuckDB-Wasm;
   4. the result becomes evidence objects;
   5. the response is composed only from that evidence.

   Starter questions are built from the mapped fields. The following are declined: SQL, record-level or identifier requests, clinical advice, unmapped measures, calendar questions without confirmation, and public-data questions, which are redirected to Public analytics. Causal questions get an association caveat. No public MIMIC evidence is used in this mode.
10. **Exports without rows.** *Download Analysis Summary* (JSON or CSV) contains aggregates and quality counts only. *Download Mapping* contains column names, roles, workflow configuration and targets, and can be imported for the next file.
11. **Graceful limits.** Size and row limits come from measurements in Chromium ([docs/workspace.md](../workspace.md#performance)). Larger files are refused before reading, with guidance. Engine error texts are never shown, because they can quote values.
12. **Loaded on demand.** The Workspace page and the engine load only when a visitor opens *Analyze Your Data*. Public dashboard visitors download none of it.

## Consequences

- A visitor can analyse their own laboratory or ED extract with the governed method, with no account or server. A reviewer can try the same path in about two minutes with the synthetic samples.
- The workspace rules live in TypeScript beside the published Python/dbt rules. Unit tests pin the shared behaviours (statistics from detail records, never a median of medians; reason accounting; display minimums; target status) on hand-computed files, so the two cannot drift silently.
- Browser memory bounds file size. The tested maximum is documented, and larger extracts should be filtered first.
- The public application remains intended for analytical evaluation. It is not presented as an environment approved for identifiable patient information.
