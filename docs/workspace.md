# Healthcare Data Workspace

**Analyze Your Data** in H-Analyze lets a visitor apply the governed H-Analyze method to their own laboratory or emergency department workflow file. The file is processed locally in the browser with DuckDB-Wasm and is not uploaded by H-Analyze. Design decisions: [ADR-011](adr/ADR-011-local-healthcare-data-workspace.md).

> H-Analyze's public application is intended for analytical evaluation. Do not use identifiable patient information or protected health information unless the environment has been appropriately reviewed and approved for that use.

## Execution modes

| | Published analytics mode | Local workspace mode |
|---|---|---|
| Data | Open MIMIC-IV and MIMIC-IV-ED sample files | The visitor's own file, or a synthetic sample |
| Engine | Python + dbt + DuckDB, at build time | DuckDB-Wasm in a Web Worker, in the visitor's browser |
| Output | Disclosure-audited static snapshot | In-memory session tables, gone on refresh or Clear workspace |
| Rules | Governed metric registry, controlled query engine | Workspace metric registry: the same statistics, status rules and display minimums |
| Targets | Illustrative targets | None by default; optional **User-provided target** |

dbt does not run in the browser.

## The four steps

1. **Data.** Choose a workflow (*Laboratory turnaround*, *Emergency department flow* or *I'm not sure*), then drop a file or choose one. *Try with synthetic lab data* and *Try with synthetic ED data* load invented sample files.
2. **Mapping.**
   - Confirm what each column means. Each suggestion shows its confidence and the reason for it.
   - Answer *What does this timestamp represent?* for ambiguous names.
   - Choose the date order if the file cannot show it.
   - Say whether the dates are real operational dates.
   - Optionally enter user-provided targets.
   - The mapping can be downloaded and imported again.
3. **Quality.** Review every source row as ready, flagged or excluded, with reason counts, a reconciliation line and the measures that can be calculated.
4. **Analysis (My Analysis).** Read the **Executive Summary** (3–5 findings selected by documented rules, with a print-friendly view), then use the generated dashboard (4–6 KPIs and charts chosen by workflow, measures and mapped categories), a measure selector and a filter. *Ask H-Analyze about this analysis* opens the "My data" conversation.

Mapping and Quality can be revisited without losing the file. **Clear workspace** returns to the start.

## Supported files

| Type | Notes | Limit |
|---|---|---|
| CSV (`.csv`, also `.txt`/`.tsv` text) | UTF-8, header row, delimiter detected | 150 MB |
| XLSX (`.xlsx`, `.xlsm`) | Worksheet selector; dates converted to ISO text; password-protected workbooks refused | 25 MB |
| Parquet | Flat columns only (no nested types). Decoded in JavaScript (hyparquet, in a module worker) and registered with the engine as text, like CSV: DuckDB-Wasm's Parquet extension is not bundled and extension loading is off | 150 MB |

| Other limits | Value |
|---|---|
| Rows | 1,000,000 |
| Columns | 2 to 200 |
| Recommended | up to 250,000 rows |

The following are refused with a plain-language reason. No error message quotes file contents.
- `.xls`, `.xlsb`, `.ods` and `.numbers` files.
- Mislabelled or binary files.
- Empty files, and files with a header row but no data rows.
- Corrupt or protected workbooks, and empty worksheets.
- Blank or duplicate header names.
- Invalid UTF-8.
- Oversized files.

Running out of browser memory and an unsupported browser (no WebAssembly or Web Workers) are reported the same way.

## Supported healthcare workflows

| Workflow | One row is | Identifier (required) | Timestamps | Categories |
|---|---|---|---|---|
| Laboratory | one test on one specimen | Specimen / order ID (+ Test when mapped) | Order placed, Specimen collected, Received in laboratory, Analysis started, Result available, Result verified, Result transmitted | Test, Test category, Priority, Care unit, Department, Shift |
| ED / encounter | one encounter | Encounter ID | Arrival, Triage, Provider assessment, Diagnostic event, Disposition decision, Admission (conditional), Departure | Department, Encounter type, Acuity, Arrival mode, Disposition, Care unit |

A supported analysis needs an identifier and at least two mapped timestamps. If a file has fewer than two readable timestamp columns, or no column matches a healthcare field, H-Analyze shows: *"H-Analyze could not identify enough healthcare workflow fields to build a supported analysis."* It then lists the requirements. Generic, non-healthcare analysis is out of scope.

## Data profiling

Every column is profiled with SQL over the whole file, as text. It gets non-null and distinct counts, numeric and date-likeness, maximum length and personal-information value patterns. The file also gets an exact-duplicate count and an 8-row preview.

**Timestamps.**
- Columns where at least half the values look like dates are tested against ISO, `YYYY/MM/DD`, month-first and day-first (slash and dash) and `DD.MM.YYYY`, with or without times and AM/PM.
- Every candidate format is tried on a reproducible sample of 5,000 values. The chosen format is then counted over the whole column.
- If both date orders read every value, the user chooses.

**Detected types.**

| Type | Rule |
|---|---|
| Date and time / Date only | At least 80% of values read as timestamps |
| Identifier | An ID-like name with many distinct values, or mostly unique short values |
| Number | At least 95% numeric |
| Category | At most max(12, 20% of rows, capped at 200) distinct values |
| Text | Anything else |
| Empty | No values |

**Possible personal information.** Detection is conservative and not guaranteed.
- By name: person name, MRN or patient identifier, government identifier, address, phone, email, date of birth, insurance identifier.
- By values: at least 50% emails, SSN-shaped values or phone-shaped values.

These columns are hidden in the preview, cannot be mapped, and are excluded from analytics, charts, tooltips, exports and Ask H-Analyze. Identifiers are masked in the preview, which shows only the last two characters.

## Semantic mapping

- Suggestions use column names, normalised and without time words such as "time" or "date", together with detected types. A name that is a known synonym gets high confidence. A name that contains a synonym's words gets medium. The reason is shown.
- **Ambiguous timestamps are never assigned silently.**
  - Laboratory: *result*, *report*, *complete* and *final* can each mean several events.
  - ED: *admit* and *discharge* can mean the decision or the event.
  - Bare *timestamp* and *date* names are not assigned at all.
- Validation errors block the next step: duplicate mapping, missing required identifier, unknown role, sensitive column mapped, unreadable timestamps, unanswered ambiguous timestamp, unchosen date order, timestamps used as an identifier or category, and no measurable interval.
- Warnings and notes do not block: partly unreadable timestamps, date-only values, missing identifiers, many categories, no Test column, calendar off.
- **Calendar:** *"Are these real operational dates suitable for calendar trend analysis?"* Only **Yes** enables weekly and monthly views. Hour-of-day views never depend on calendar dates.

## Data quality

Flag, explain and account: nothing is silently dropped or cleaned.

| Reason | Action | Applies to |
|---|---|---|
| Missing identifier | Excluded | Row |
| Duplicate record (exact repeat; first kept) | Excluded | Row |
| Same workflow key with conflicting values | Excluded | Row |
| Missing timestamp: *event* | Excluded | Measure |
| Unreadable timestamp: *event* | Excluded | Measure |
| Negative duration (end before start) | Excluded | Measure |
| Not applicable: no *conditional event* recorded | Not applicable | Measure |
| Zero duration (identical timestamps) | Flagged | Measure |
| Statistical outlier (log-scale IQR rule: above exp(Q3 + 3·IQR) of ln minutes) | Flagged | Measure |
| Workflow events out of sequence | Flagged | Row |

Each source row is classified once against the primary measure as ready, flagged or excluded. The reconciliation line must add up: `source rows = ready + flagged + excluded`.

## Generated metrics

Measures are derived from the mapped timestamps:
- each consecutive stage of the mapped chain;
- the end-to-end interval when three or more events are mapped;
- named spans, such as *Length of stay (Arrival → Departure)* or *Receipt → Result available (in-lab)*.

The **primary measure** is length of stay for ED, and collection → result (or order → result, or receipt → result) for laboratory. Otherwise it is the widest interval. There are at most 10 measures.

Each measure has its eligible population, flagged count, exclusions, allowed dimensions and limitations.

**Statistics.**
- The statistics are n, median, mean, P90, P10, P25, P75, min, max and within-target share.
- They are computed with `quantile_cont` over each group's own eligible records. No figure is a median or mean of other medians.
- Values below the display minimum (10 for medians and means, 30 for P10 and P90) are shown with **†** as unstable, not hidden.
- With a user-provided target, the status is *within* (median ≤ target) or *outside*. No approaching band is assumed.

## Dashboard

My Analysis is laid out for an operational review:
Header: "My Analysis · Laboratory Turnaround-Time Performance" (or "Emergency Department Flow Performance"), one strip of records · analyzed · flagged · excluded, *Ask H-Analyze →* and one **Export** menu. Local processing is shown once, by the header badge *My Data · Local*. The file name and worksheet are under *Analysis details*.

1. **Executive Summary**: scope, data reliability and 3–5 findings as a briefing list, each with its figure, an action category and one decision consideration.
2. **KPIs**.
3. **Performance drivers**.
4. **Workflow performance**.
5. **Distribution and variation**.
6. **Volume, target and time patterns**.
7. **Data quality**: analyzed, flagged, excluded and the most material issue; every issue and its technical code under *Detailed quality findings*.
8. **Detail tables** and **Analysis details** (source, eligible population, target, calendar answer, limitations), both collapsed.

The findings are selected in a fixed order, not by how striking they are:
- headline;
- largest group difference of at least 10%;
- largest stage share with at least 20 complete paths;
- target;
- material data-quality issue;
- long upper tail.

*Export → Executive summary (print or PDF)* opens a print view (save as PDF from the browser) with aggregates only. It contains no rows, identifiers or file name, and shows a period only when the dates were confirmed. Every chart has *Interpret*. Rules and wording: [interpretation.md](interpretation.md).

| Section | Contents |
|---|---|
| KPIs (4–6) | Records analysed; median; P90; within user-provided target (only if set); flagged for review; largest share of measured time (only with at least 20 complete paths) |
| Turnaround by group | Median and P90 by each mapped category; longest-median ranking |
| Distribution and variability | Histogram (open top band); box plot (P10/P90 whiskers only for n ≥ 30) |
| Workflow stages | Time-weighted stage shares over complete paths; stage table |
| Patterns | Volume vs median (log scale); target status by group (if a target is set); records and median by hour of day; weekly or monthly trends and a heatmap only if calendar dates are confirmed |
| Detail | Full statistics by group |

Charts are chosen from the confirmed workflow, the measures, the mapped dimensions, quality and targets, not from column types. Clicking a group filters the analysis. Every filtered figure, the Executive Summary and the interpretations are recomputed locally from the same results.

## Ask H-Analyze ("My data")

On the Ask page, *Public analytics* and *My data* are separate conversations. The conversation badge reads **Analysis: My uploaded data**.

Each question follows the same path:
1. The question maps to a controlled intent: lookup, comparison, ranking, bottleneck, quality, method, target or interpretation. Interpretation intents ("Interpret this analysis", "What should leadership investigate?") reuse the Executive Summary rules.
2. The intent uses the workspace metric registry.
3. An approved template query runs on local DuckDB-Wasm.
4. The result becomes evidence objects: metric, value, n, filters, quality context, limitations, and source = uploaded workspace.
5. The response is composed from those evidence objects only.

Starter questions are built from the mapped fields. Follow-ups ("What about P90?") reuse the previous question.

The following are declined, each with a reason:
- SQL;
- record-level or identifier requests;
- clinical advice;
- unmapped measures, for example "arrival to triage" with no triage timestamp;
- calendar questions unless dates are confirmed;
- questions about MIMIC or public data, which are redirected to *Public analytics*.

Causal questions get an association caveat. No external model is used and no SQL is written from a question.

## Exports

All exports are in one **Export** menu.

- **Analysis summary**: JSON (`h-analyze-workspace-summary`, `contains_row_level_data: false`) or CSV. It contains aggregates by measure and category, quality counts, stage shares and the mapping. It never contains source rows.
- **Mapping configuration**: JSON (`h-analyze-workspace-mapping`). It contains column names, roles, confirmations, timestamp formats, calendar answer and targets, and no values. **Import mapping** re-applies it to a new file by column name and reports missing and ignored columns.

## Privacy

- The file is read with the browser's File API and loaded into an in-memory DuckDB-Wasm database in a Web Worker. XLSX workbooks are parsed by SheetJS in a separate module worker.
- No request carries file contents. A browser test sends a file containing a canary value and checks every request: same origin, GET only, no canary.
- Nothing is persisted. The same test checks that localStorage, sessionStorage and IndexedDB stay empty, and that a refresh forgets the file.
- The built site sets a Content-Security-Policy, so the page, its workers and the engine cannot connect to another origin:

  ```text
  default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self';
  img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none';
  base-uri 'self'; form-action 'none'
  ```

- DuckDB extension auto-install and auto-load are off. The engine's WebAssembly and worker files are served from the site itself.
- Error messages never include engine text, which could quote values.
- H-Analyze does not claim HIPAA compliance or certification, or suitability for protected health information.

## Performance

Measured in headless Chromium (Playwright) on a Windows laptop with the production build. The files had 9 columns: 4 timestamps and 5 categories. The step times are wall-clock times including engine start-up.

| File | Rows | Size | Read + profile | Validate | Build analysis | Filter change | Total |
|---|---|---|---|---|---|---|---|
| CSV | 100,000 | 11.9 MB | 7.5 s | 1.9 s | 1.4 s | 1.2 s | 12 s |
| CSV | 250,000 | 29.8 MB | 10.5 s | 4.4 s | 2.9 s | 2.3 s | 20 s |
| CSV | 500,000 | 59.7 MB | 16.7 s | 8.5 s | 4.9 s | 4.5 s | 35 s |
| CSV | 1,000,000 | 119.6 MB | 24.3 s | 15.2 s | 9.0 s | 7.9 s | 57 s |
| XLSX | 100,000 | 13.5 MB | 11.1 s | 2.4 s | 2.2 s | 1.2 s | 17 s |
| XLSX | 180,000 | 24.2 MB | 16.3 s | 3.5 s | 2.4 s | 2.1 s | 24 s |

**Tiers.**

| Tier | Size | Guidance |
|---|---|---|
| Recommended | Up to 250,000 rows (about 30 MB of CSV) | Every step completes in seconds |
| Tested maximum | 1,000,000 rows / 120 MB CSV; 180,000 rows / 24 MB XLSX | Works; each step can take up to about 25 s. The workspace shows a large-file note above 250,000 rows |
| Refused | Over 1,000,000 rows, 150 MB CSV or Parquet, 25 MB XLSX, or 200 columns | Refused before or during reading, with guidance to filter the extract or save it as CSV |

Browser limits apply. DuckDB-Wasm runs in a 32-bit WebAssembly memory space of at most 4 GB, and less on many phones and tablets. Very wide files and long text columns use more memory than these measurements suggest.

## Tests

- **Vitest (Node, real DuckDB-Wasm engine).** The tests cover:
  - ingestion: CSV, XLSX, multi-sheet, date cells, empty, malformed, invalid UTF-8, mixed types, all-empty columns, 100,000 rows, unsupported types, size limits and header rules;
  - mapping: exact names, synonyms, ambiguous and generic timestamps, overrides, missing required fields, duplicates, invalid timestamps, sensitive columns, date order, lab, ED, the guard, and mapping files;
  - quality: every reason code and reconciliation;
  - analytics: pinned n, mean, median, P90, quartiles, min and max on a hand-computed file; grouped medians; **no median of medians**; unstable values; user targets; parameterised filters; distribution; stage shares;
  - the dashboard;
  - Ask: lookup, follow-up, filter, comparison, ranking, bottleneck, quality, target, causal caveat and six declines;
  - the store: the full sample path and Clear workspace.
- **Playwright at 1440, 1024, 820 and 390 px.** The tests cover:
  - navigation and privacy copy;
  - both synthetic samples end to end, including the ambiguous timestamp, reconciliation, KPIs, revisiting steps, Ask "My data", context switching and Clear workspace;
  - CSV upload with network interception and storage checks;
  - a refresh that forgets the file;
  - XLSX worksheet selection;
  - unsupported and non-healthcare files;
  - the Executive Summary, its print view, chart click = filter = summary = Ask, the Data Quality section, and a Parquet upload (`assurance.spec.ts`).
- **Analytical assurance.** The workspace engine is compared with an independent Python reference on:
  - hand-derived golden lab and ED files, as CSV, XLSX and Parquet;
  - 60 seeded randomized datasets with invariants.

  See [assurance.md](assurance.md).

## Synthetic samples

`data/fixtures/synthetic/workspace/` contains two invented files generated by `web/scripts/make-workspace-samples.mjs`, with a fixed seed. No values come from MIMIC or any other real dataset. See the fixture README for their deliberate defects.
