# Synthetic workspace samples

The two files here are the **Synthetic sample data** of the Healthcare Data Workspace (*Try with synthetic lab data* and *Try with synthetic ED data*; [docs/workspace.md](../../../../docs/workspace.md)). The seeded generator `web/scripts/make-workspace-samples.mjs` invents every value, so the output is deterministic. No MIMIC row and no real person, encounter or specimen is used.

- Dates fall in the 12 weeks from 5 January 2026. They are not the 2001 dates of the pipeline fixtures in the parent folder, because these files exercise calendar handling in the workspace.
- `mrn` in the laboratory file holds invented `MRN-` numbers. They demonstrate that personal-information columns are detected, hidden and excluded.
- Identifiers are short, and the files stay well under the leak guard's 1 MB limit.

## `lab_turnaround_sample.csv`

565 rows, ISO timestamps. One row is one test on one specimen.

| Deliberate defect | Expected handling |
|---|---|
| A test with no result time | Missing timestamp: Result available (excluded from collection → result) |
| A result before collection | Negative duration (excluded) |
| Received time `2026-02-30 25:61` | Unreadable timestamp (excluded from measures using receipt) |
| A row with no specimen ID | Missing identifier (excluded) |
| Five rows with no priority | Grouped as "Not recorded" |
| A result two days after receipt | Statistical outlier (flagged, kept) |
| Received before collected | Workflow events out of sequence (flagged) |
| Same specimen and test with a different result time | Conflicting duplicate (excluded, both rows) |
| Three exact repeated rows | Duplicate record (excluded; first kept) |

With `result_time` confirmed as *Result available*, the quality review reads **565 source rows = 548 ready + 4 flagged + 13 excluded**.

## `ed_encounter_sample.csv`

422 rows, US month-first timestamps (`MM/DD/YYYY hh:mm`). One row is one encounter.

| Deliberate defect | Expected handling |
|---|---|
| An encounter with no departure | Missing timestamp: Departure (excluded from length of stay) |
| Departure before arrival | Negative duration (excluded) |
| Arrival `TBD` | Unreadable timestamp (excluded) |
| Provider seen before arrival | Workflow events out of sequence (flagged) |
| A row with no encounter ID | Missing identifier (excluded) |
| Two rows with no arrival mode | Grouped as "Not recorded" |
| Two exact repeated rows | Duplicate record (excluded; first kept) |

Regenerate with `node web/scripts/make-workspace-samples.mjs`. The Vitest and Playwright suites pin the resulting counts.
