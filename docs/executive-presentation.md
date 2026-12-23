# Executive presentation standard

How H-Analyze presents its governed results to senior leadership and boards. The rule is **insight first, detail on demand**. This is presentation only. Metric definitions, the statistical contract, disclosure controls, interpretation rules and Ask evidence are unchanged by it.

## What each audience sees

| Audience | Sees without clicking | Finds through progressive disclosure |
|---|---|---|
| Board member (30 seconds) | Page title, headline figures with target status, key findings with an action category, the main charts | — |
| Operations leader (2 minutes) | Filters, the active filter as a chip, group comparisons, target status | *Interpret* on any chart; *View data* and *Details and limitations* in the card menu |
| Analyst or recruiter (5 minutes) | Data Quality page: data health, material findings, pipeline status | *Technical detail* on Data Quality; *About & technical proof* (methodology, contract, assurance, tests, build); Ask H-Analyze; the workspace |

## Hierarchy

1. **Page title** with a one-line subtitle, and one page-level indicator: *Analytical checks passed ✓*. Its tooltip states the scope: turnaround-time and stage calculations are re-checked by the independent reference implementation, while volume, coverage and pipeline counts are checked by the data tests. It is shown only when this build's `analytical_assurance.json` passed.
2. **Sections**: headline figures, key findings or Executive Summary, performance drivers, workflow, data quality.
3. **Chart titles**: one title per card, in business language. Examples: *Laboratory turnaround time by priority*, *Where admitted-patient ED time accumulates*. The governed visual title and question are unchanged in the snapshot; display titles live in `web/src/lib/titles.ts`.

A page note appears only when the page would be misread without it. The only one is on Workflow Bottlenecks: "Stage means are additive; medians are not." Every other methodological statement is placed where it applies: on the chart, in its details, in the interpretation's limitations, or in About & technical proof.

## Executive Overview

- **Headline figures**: ED visits, median ED length of stay, laboratory specimens, median laboratory turnaround. Each shows one value, target status where a target exists (labelled *Illustrative target*), and one line of context (P90, within-target share, n).
- **Key findings**: the interpretation of each chart on the page, in page order. These are the same statements its *Interpret* panel shows. Each finding has:
  - its supporting figure;
  - the chart it comes from;
  - the statement;
  - an action category (Investigate, Compare, Monitor, Validate, Review) with the consideration.
- **Performance drivers**, then **Targets and workflow**.

## Chart card anatomy

| Element | Where |
|---|---|
| Title, subtitle (measure, unit, eligible n, target) | Always visible |
| Reliability (Strong / Moderate / Limited) | Quiet label with a level dot; reasons in the tooltip |
| Alternate views that change the question (Histogram / Box plot, Mean / Total, Arrival mode / Disposition) | Visible toggle |
| *Interpret* | The one visible action |
| *View data* (the governed table), *Measure shown* (All / Median / P90), *Details and limitations* | The card's "•••" menu |
| Filter status | Only while a filter is active: *Filtered*, *Highlighted*, *Not applicable* as a small label; *Not filtered* as quiet text, so a whole-sample figure is never mistaken for a filtered one |
| Notes that change how a chart is read (the scatter's correlation note, the box-plot whisker definition) | Visible under the chart |
| Technical notes (withheld groups, top-N, colour scale, groups not drawn), the governed question, *why this view*, the known limitation, assurance coverage | *Details and limitations* |

Headline figures have no menu and no interpretation.

## Filters

There is one row of selects and the active filter appears as a chip, for example "Lab priority: STAT ×". Its × clears the filter. Because there is one filter at a time, a separate reset button would repeat the chip. When no filter is active, one hint appears near the filters: "Tip: Select a chart category to filter compatible visuals." Pages without filters show no filter bar.

## My Analysis (workspace)

- **Title**: "My Analysis · Laboratory Turnaround-Time Performance" (or "Emergency Department Flow Performance"), followed by one metadata strip: records · analyzed · flagged · excluded.
- **Actions**: *Ask H-Analyze →* and one **Export** menu:
  - executive summary (print or PDF);
  - analysis summary (CSV);
  - analysis summary (JSON);
  - mapping configuration.
- **Local processing**: one indicator, the header badge *My Data · Local* (tooltip: "Processed in this browser; not uploaded."). The full privacy statement is on the Data step.
- **Executive Summary**: a briefing list with the same anatomy as the Overview key findings.
- **Data quality**: analyzed, flagged, excluded and the most material issue. Every issue, with its handling and technical code, is under *Detailed quality findings*.
- **Analysis details**: the source file and worksheet, the eligible population, the user-provided target, the calendar answer and the measure's limitations. It is collapsed by default.

## Duplicate-control rule

No two visible controls lead to the same experience without a reason. A browser test (`web/tests/e2e/redundancy.spec.ts`) checks this on every page:
- each in-app destination has one visible link;
- one control opens *About & technical proof*, and the footer has no buttons;
- one *Analyze Your Data* link;
- no per-card Chart/Table toggle, *Why this chart*, filter instruction or verification badge;
- one Export control and one Ask action in My Analysis;
- one trust line on Ask.

## About & technical proof

- **Methodology & data**: Data · Calculations · Targets · Privacy · Interpretation.
- **Technical proof**: Pipeline · Analytical assurance · Testing · Build.

Each group is expandable and shows a one-line summary. All counts come from the build's records (manifest, registry, `build_info.json`, `analytical_assurance.json`).
