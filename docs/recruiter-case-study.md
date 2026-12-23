# H-Analyze by ProbeSyQ

**Healthcare Analytics Engineering & Decision Intelligence**: a case study

*Live application:* [chinorumbam2000-ux.github.io/h-analyze-by-probesyq](https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/) · *Source:* [github.com/chinorumbam2000-ux/h-analyze-by-probesyq](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq) · *Reading time:* about 4 minutes

## Challenge

Ask a hospital "how long do lab results take?" and you can get several different answers. One report starts the clock at order time, another at collection. One counts point-of-care tests, another drops specimens with missing results without saying so. Emergency department length of stay has the same problem, and the data behind both sits across many tables: visits, admissions, transfers, specimens, results and medication charting.

The challenge was to build an analytics product that answers turnaround-time questions **consistently, transparently and safely**:
- one definition per measure;
- every exclusion accounted for;
- no number that cannot be traced back;
- a public application that never exposes a small group of patients.

## Solution

H-Analyze is a governed analytics pipeline with a public front end. Real, de-identified emergency department and laboratory data from the MIMIC-IV open sample flows through a tested dbt project into a dimensional model. From there it goes into a registry of governed metrics, and then into disclosure-safe data products. Anyone can explore the results in a five-page dashboard, or ask questions in plain English and see the evidence behind every number in the answer.

It is deliberately an **operational analytics** product. It measures workflow timing and data quality. It does not diagnose, recommend treatment or show individual patients.

## How It Works

```text
Healthcare Data → Validated Acquisition → DuckDB → dbt Transformations → Facts & Dimensions
   → Governed Metrics → Disclosure-Safe Data Products → Interactive Dashboard → Ask H-Analyze
```

1. **Acquire.** One command downloads the open MIMIC-IV Clinical Database Demo and MIMIC-IV-ED Demo files, verifies them against pinned SHA-256 checksums and rebuilds DuckDB from scratch.
2. **Transform.** dbt types and flags every source row, links ED stays to admissions, care units and medication charting, and builds a shared event model.
3. **Measure.** A single configuration-driven engine computes every turnaround interval, so ED, lab and stage facts all use the same rules.
4. **Govern.** Every metric, dimension, target and disclosure rule is declared once. A controlled query engine compiles requests from that registry and refuses anything it does not know, including free-form SQL.
5. **Publish.** Only aggregates are exported. Small cells are withheld, along with any further cells that would let a withheld value be worked out, and an audit proves it. The React dashboard and Ask H-Analyze read that one published surface.

## Analytics Engineering

The dbt project follows a layered design:
- **staging:** typed, renamed and flagged source data;
- **intermediate:** linkage and the event model;
- **core:** facts and dimensions;
- **ops marts:** reconciliation and pipeline status.

Seeds hold the configuration that would otherwise be hard-coded: TAT definitions, populations, workflow stages, illustrative targets and reason codes.

Two choices show the engineering discipline:
- **Median and P90 are never stored.** They are calculated from eligible detail rows at query time, because percentiles cannot be averaged or summed. A test fails the build if anyone tries to store them.
- **Only real timestamps are modelled.** MIMIC records collection time and when a result became available in the lab system. It does not record receipt, verification or interface times, so H-Analyze models only what exists. It labels the hospital admission time as a proxy, and calls Pyxis medication *charting* what it is.

## Key Healthcare Metrics

On the 100-patient public sample (not hospital-wide performance, not a benchmark):

| Measure | Result |
|---|---|
| ED length of stay | median 350.5 min, P90 943.2 min (222 stays), approaching the 360-minute illustrative target |
| Lab collection to first result | median 66 min, P90 173 min (9,202 eligible specimens) |
| STAT vs routine first result | STAT median 59 min, approaching its 60-minute illustrative target; routine 79 min, within its 240-minute target |
| Admitted ED pathway | 81% of measurable time before the admission decision, 19% after it (boarding proxy) |
| Lab pathway | 71% of measurable time waiting for the first result, 29% from first to last result |

Each figure carries its sample size, illustrative-target status and limitations, wherever it appears.

## Data Quality

The most persuasive part of the project may be what it does with bad data. H-Analyze **does not silently clean inconvenient records**. Three real issues turned up in the source:
- **Admission id vs disposition.** 12.8% of ED stays that carry a hospital admission id are not marked as admitted, mostly observation stays discharged home. They are kept, flagged, and left out of admission-based populations by rule.
- **Pyxis outside the ED stay.** Medication charting appears before arrival or after departure for 7.4% of stays with Pyxis rows. Those rows are flagged and not used for the arrival-to-first-medication milestone.
- **Negative arrival-to-admission time.** One admitted stay has an admission time before ED arrival. It is excluded from that single measure with a named reason, and counted.

Every measure reconciles exactly: population = eligible + excluded by reason, and a test enforces it. All 112,440 source rows reach staging, with none lost. The Data Quality page shows all of this to the user instead of hiding it.

## Interactive Analytics

The dashboard has five pages: Executive Overview, ED Flow, Laboratory Performance, Workflow Bottlenecks, and Data Quality & Pipeline. Every chart states the question it answers, and its form follows that question:
- box plots and histograms for distributions;
- stage bars for bottlenecks;
- a heatmap for priority by collection hour;
- a scatter plot for volume against turnaround;
- funnels for population accounting.

Clicking a category filters the page. Every chart has a table view and a short note on why that chart was chosen.

## Ask H-Analyze

Ask H-Analyze answers questions such as *"How does lab TAT differ between STAT and ROUTINE?"* It maps the question to one of a fixed set of approved analytical intents and reads the same governed results as the dashboard. It answers in four parts:
- the **answer**;
- the **evidence** for each number: metric, n, filter, source query and data tier;
- an **interpretation**;
- a **limitation**.

A link opens the matching dashboard view.

It handles follow-ups ("what about P90?"), synonyms and small typos. It also asks for clarification when a question is ambiguous. **No arbitrary SQL is generated and no generative AI model is involved.** It declines calendar questions, because MIMIC dates are shifted, and it declines clinical or patient-level requests, explaining why each time.

## Responsible Data Use

- The public application uses only the open MIMIC-IV sample datasets, downloaded from the publisher at build time. No source data is stored in the repository.
- The browser receives aggregate tables only: no identifiers, timestamps or patient-level rows.
- Small groups are withheld. A mathematical audit and an independent scan of the built site confirm that nothing withheld can be recovered.
- Credentialed MIMIC data stays on the builder's machine and never reaches GitHub, CI, hosting or an AI service.

## Technical Architecture

| Layer | Technology |
|---|---|
| Pipeline | Python 3.13, uv, DuckDB, dbt-core with dbt-duckdb, SQL |
| Governance | YAML metric registry, controlled query engine, disclosure audit, public-safety scanner |
| Front end | React, TypeScript, Vite, ECharts, a lazy-loaded Ask H-Analyze module |
| Quality | dbt tests, pytest, Vitest, Playwright at four viewports, an Ask golden-question set |
| Delivery | GitHub Actions CI (Linux and Windows) and gated GitHub Pages deployment |

The live site's About & technical proof dialog (Technical proof tab) shows the test counts from the build that produced it.

## What This Project Demonstrates

- **Analytics engineering:** a layered dbt project, a dimensional model, configuration in seeds, and statistics computed correctly from detail.
- **Data quality judgment:** issues found, flagged, reconciled and shown openly rather than cleaned away.
- **Metric governance:** one definition per measure, served identically to every consumer.
- **BI design:** charts chosen for the question, cross-filtering, accessible table views, responsive layouts.
- **Governed natural-language analytics:** question answering grounded in evidence, with no free SQL.
- **Responsible healthcare data handling:** open data, aggregates only, audited small-cell protection.
- **Software delivery:** reproducible builds, broad automated testing and gated deployment.

## Live Application

[chinorumbam2000-ux.github.io/h-analyze-by-probesyq](https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/). Start on the Executive Overview, then try [Ask H-Analyze](https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/#/ask). A [60-second walkthrough](h-analyze-walkthrough.md) is available.

## Source Code

[github.com/chinorumbam2000-ux/h-analyze-by-probesyq](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq). The [README](../README.md) gives the overview, [architecture](architecture.md) covers the layers, and the [decision records](adr/) explain why each choice was made.
