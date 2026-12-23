# Executive interpretation

How H-Analyze turns a governed result into board-readable statements (ADR-012): "Interpret this chart", the workspace Executive Summary and the interpretation questions in Ask H-Analyze.

**No AI language model is used.** Every statement comes from a fixed template, filled with numbers from the governed result the chart displays. It is checked by tests that trace each number back to its cell. Nothing is sent to an external service.

Contents:
- [Principles](#principles)
- [The interpretation object](#the-interpretation-object)
- [Rules by chart type](#rules-by-chart-type)
- [Language rules](#language-rules)
- [Decision considerations](#decision-considerations)
- [Data reliability in an interpretation](#data-reliability-in-an-interpretation)
- [Executive Summary](#executive-summary)
- [Print and save as PDF](#print-and-save-as-pdf)
- [Ask H-Analyze](#ask-h-analyze)
- [Tests](#tests)

## Principles

1. **Evidence first.** A statement may only state numbers that are in the chart's governed result, or are derived from those numbers by a documented operation:
   - difference;
   - percentage difference;
   - share-point difference;
   - ratio.
2. **Same object, same values.** The chart, its table, the interpretation, the Executive Summary and Ask read the same result object.
3. **No hidden data.**
   - Interpretation reads aggregates only, never rows.
   - On the public site it reads the disclosure-controlled snapshot. Withheld cells are invisible to it, so they cannot be stated, approximated or inferred.
   - Groups below the display minimum are not ranked or compared.
4. **Description, not causation.**
   - Differences are associations.
   - Stage shares show where time is spent, not why.
   - Volume and turnaround on one chart are an association, never a correlation claim.
5. **Deterministic.** The same result always produces the same words.

## The interpretation object

`interpretVisual(visual, context)` in `web/src/interpret/engine.ts` returns:

| Field | Meaning |
|---|---|
| `chart_id`, `kind` | the chart and the rule that interpreted it |
| `metric`, `measure`, `filters`, `comparison` | what was interpreted, under which filter, compared by which dimension |
| `finding` | Key finding (one or two sentences) |
| `operational_meaning` | what the figure means operationally (omitted when there is nothing to add) |
| `decision_consideration` | one bounded consideration (see below) |
| `sample_size` | eligible records behind the chart |
| `data_reliability` | level, summary and reasons |
| `limitations` | scope, association and target provenance notes |
| `evidence_query_ids` | the governed query ids every number comes from |

Each sentence is a `Statement`: text plus the list of numbers in it, each with its source. The source is either a cell (query id, metric, group) or a derived operation with its inputs.

Sections with no content are omitted from the panel. KPI tiles, tables and pipeline-health cards have no interpretation; their values are stated directly.

## Rules by chart type

| Chart type | Rule | Finding |
|---|---|---|
| Group comparison (bar) | comparison | Highest and lowest displayable groups, with n, and the largest observed difference: absolute, plus a percentage only when the reference is above zero. Below a 5% relative difference the groups are called similar. |
| Ranking | comparison (ranking) | Top group and the next one. Only groups meeting the display minimum; ties by larger n, then label. |
| Distribution (histogram) | distribution | Busiest band. Upper-tail sentence when P90 ≥ 2 × median; otherwise P90 and median stated plainly. |
| Variation (box plot) | variation | Widest and narrowest middle half (P25–P75). |
| Target | target | Share within the target, the gap of the median, and the group with the most records outside. The target's provenance is always stated: illustrative on the public site, user-provided in the workspace, never a benchmark. |
| Workflow stages | bottleneck | Largest share of measured workflow time over complete paths, with the share-point gap to the next stage. Not named below 20 complete paths, where the consideration is to validate stage timestamps. |
| Two-way (heatmap) | two-way | Highest and lowest cells with at least 10 records. Cells under the minimum and unspecified labels are not described. |
| Volume and turnaround (scatter) | scatter | Highest-volume and longest-turnaround groups. No causation and no correlation claim. |
| Volume, funnel, hour of day, exclusion reasons | volume | Largest group, busiest hour, most common exclusion reason, or the drop between funnel steps. |

"Not recorded" and the published engine's catch-all groups are counted but never ranked, compared or named.

## Language rules

| Situation | Wording |
|---|---|
| relative difference below 5% | "similar" |
| otherwise | "higher" / "lower", "the largest observed difference" |
| percentage against a zero reference | not stated |
| statistic names | "median", "P90" ("one in ten took longer than …"), never "average" for a median |
| targets | "illustrative target" (public) or "user-provided target" (workspace) |

Forbidden in every generated statement (contract `interpretation.forbidden_words`):
- "significant", "significantly";
- "causes", "caused", "because", "due to";
- "probably", "maybe", "seems like", "AI thinks";
- "cool insight", "interesting result", "bad performance";
- forbidden claims: "certified", "clinically validated", "100% accurate", "guaranteed".

## Decision considerations

Every interpretation and finding has exactly one decision category:

| Category | Used for |
|---|---|
| investigate | a meaningful group difference, a long upper tail, wide variation |
| compare | volume against turnaround, a heatmap cell against similar periods |
| monitor | similar groups, every record within target, the headline |
| validate | limited reliability, too few complete paths, the largest exclusion reason |
| review workflow | records outside the target, rankings, funnel drops |
| review resource and process data | the largest stage share, the busiest hour |

Considerations never prescribe staffing levels, clinical practice, treatment or patient-level actions. When reliability is Limited, the consideration is always to validate the data first.

## Data reliability in an interpretation

The reliability level comes from the framework in [assurance.md](assurance.md#data-reliability-framework). It is Strong, Moderate or Limited, from documented thresholds, and it is never called statistical confidence.

The panel shows the level, its inputs (for example "Moderate — 9,202 eligible tests, 17.3% excluded.") and the rule that set it. The same level appears on the card's quiet "Reliability" label. Its tooltip gives the inputs, for example "Strong — 2,841 eligible workflows, 2.1% excluded, no unresolved mapping issues."

## Executive Summary

My Analysis in the Healthcare Data Workspace opens with an Executive Summary (`web/src/interpret/summary.ts`). It shows:
- its scope (measure, eligible records, source rows, the active filter, and the period when the dates were confirmed as calendar dates);
- 3–5 findings;
- the data reliability.

**Selection rules.** Findings are chosen in a fixed order, not by how striking they are:
1. **Headline**: median and P90 of the measure.
2. **Largest group difference**: the first dimension, in dashboard order, whose highest and lowest displayable groups differ by at least 10%. The filtered dimension is skipped.
3. **Where workflow time accumulates**: the largest stage share, when there are at least 20 complete paths.
4. **Target**: share within the user-provided target, when one was entered.
5. **Material data-quality issue**: when at least 5% of rows are excluded or flagged, the most common reason.
6. **Long upper tail**: when P90 ≥ 2 × median.

The summary shows at most 5 findings. When fewer than 3 meet the rules, it says so rather than adding weaker ones.

**Page order.** My Analysis is laid out in this order:
1. Executive Summary;
2. headline figures;
3. performance drivers;
4. workflow performance;
5. distribution and variation;
6. volume, target and time patterns;
7. Data Quality, in board-readable labels with the technical codes in a collapsed list;
8. detail tables and "Analysis details", both collapsed.

**Groups at a glance.** The executive table shows group, n, median, P90, target status and group reliability. Values under the display minimum carry "†".

## Executive Overview key findings

The public Executive Overview shows **Key findings** after its headline figures. They are the interpretations of the charts in the page's main sections, in page order (at most four). Each is the same statement that chart's *Interpret* panel shows, with its supporting figure and an action category. A browser test checks that each key finding equals its chart's interpretation. Presentation: [executive-presentation.md](executive-presentation.md).

## Print and save as PDF

*Executive summary (print or PDF)* in My Analysis' Export menu opens a print view. It contains:
- an optional title (with a warning not to enter patient or organisation identifiers) and the scope;
- the headline figures and the key findings;
- the group chart, distribution and stage chart, and the groups table;
- the decision considerations;
- a data-quality summary and the limitations;
- provenance: contract version, rule-based statement, date.

It never contains rows, identifiers or the uploaded file's name. The browser's print dialog saves it as PDF; nothing is uploaded.

## Ask H-Analyze

These questions are recognised as interpretation requests. Their answers reuse the same rules:

| Question | Public site | My data |
|---|---|---|
| Interpret this analysis | interpretations of the Executive Overview charts | the Executive Summary findings |
| What does this chart mean? | interpretation of the previous answer's chart (asks "Which chart?" if there is none) | points to *Interpret* on the card, then gives the Executive Summary findings |
| What should I pay attention to? | overview charts whose consideration is not monitor-only | findings after the headline |
| What is the main bottleneck? | the stage interpretation | the stage interpretation |
| What is the most important finding? | the first overview interpretation with an action beyond monitoring | the first finding after the headline |
| What should leadership investigate? | the decision considerations | the decision considerations |

Each answer lists its evidence: query ids, metrics, groups and sample sizes.

## Tests

- `web/tests/unit/interpret/interpret.test.ts`: exact wording for each rule and edge cases:
  - ties, single group, zero reference, similar groups;
  - below-minimum groups, unspecified groups, too few complete paths;
  - limited reliability, target provenance;
  - contradictions between sentences.
- `web/tests/unit/interpret/ask.test.ts`: intent recognition, and Ask answers equal to the summary and chart interpretations.
- `web/tests/unit/workspace/assurance.differential.test.ts`: on every seeded dataset, each interpretation's numbers are traced to the result. Its comparisons, upper tail, largest stage and reliability level are checked against the independent reference.
- `web/tests/e2e/assurance.spec.ts` (all four viewports):
  - the panel, indicators and tooltips;
  - Overview key findings equal to each chart's interpretation;
  - the Executive Summary and print view;
  - chart click = filter = summary = Ask;
  - Parquet upload;
  - the public Ask intents;
  - no forbidden words and no horizontal scroll.
