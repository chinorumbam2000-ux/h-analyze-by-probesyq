# H-Analyze by ProbeSyQ

**Healthcare Analytics Engineering & Decision Intelligence**

[![CI](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq/actions/workflows/ci.yml/badge.svg)](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq/actions/workflows/ci.yml)
[![Pages](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq/actions/workflows/pages.yml/badge.svg)](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq/actions/workflows/pages.yml)

### Open H-Analyze

**[chinorumbam2000-ux.github.io/h-analyze-by-probesyq](https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/)**: the live public application, free, no login, opens on the dashboard. Or go straight to **[Ask H-Analyze](https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/#/ask)** or **[Analyze Your Data](https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/#/workspace)**.

### Explore the Source

You are in it: **[github.com/chinorumbam2000-ux/h-analyze-by-probesyq](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq)**

H-Analyze is a **healthcare analytics platform** combining analytics engineering, business intelligence and governed natural-language analytics on real open healthcare data. It turns emergency department and laboratory records from the MIMIC-IV open sample into tested dbt models, governed metrics and disclosure-safe data products, then presents them as an interactive dashboard and a question-answering view whose every number shows its evidence. The **Healthcare Data Workspace** applies the same governed method to a visitor's own laboratory or ED file, processed locally in the browser.

| | |
|---|---|
| **What is it?** | A working analytics product: a reproducible dbt + DuckDB pipeline, a governed metric layer, a five-page BI dashboard and Ask H-Analyze, published as a public static site. |
| **What problem does it solve?** | Turnaround-time performance, bottlenecks and data quality are hard to evaluate consistently when operational data is spread across many tables and workflows. H-Analyze defines each measure once and computes it the same way everywhere. |
| **What does it demonstrate?** | Dimensional modelling, dbt, governed metrics, data-quality reconciliation, disclosure control, BI design and evidence-grounded natural-language analytics, with CI on every change. |
| **Can I use it?** | Yes, in the browser, with nothing to install. **Public Analytics** runs on the 100-patient MIMIC-IV open sample and is labelled **MIMIC-IV Open Sample · Public Analytics**. **Analyze Your Data** analyses your own laboratory or ED file locally in the browser, or a synthetic sample. |

[![H-Analyze Executive Overview](docs/screenshots/executive-overview.png)](https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/)

## What H-Analyze Is

H-Analyze is a ProbeSyQ analytics product for **turnaround-time (TAT) analytics** in emergency department and laboratory workflows. It is an operational analytics application: not a clinical system, not clinical decision support, and it gives no clinical advice.

The project story in one diagram:

```text
Healthcare Data            open MIMIC-IV and MIMIC-IV-ED sample files (PhysioNet)
      ↓
Validated Acquisition      checksum-verified download with bounded retries
      ↓
DuckDB                     raw layer, rebuilt from scratch on every build
      ↓
dbt Transformations        staging → linkage → shared event model → one TAT engine
      ↓
Facts & Dimensions         ED visits, lab specimens and results, workflow stages
      ↓
Governed Metrics           one registry of metrics, dimensions, targets and rules
      ↓
Disclosure-Safe Products   aggregates only, small cells withheld, audited
      ↓
Interactive Dashboard      five BI pages with cross-filtering
      ↓
Ask H-Analyze              plain-English questions answered from the same results
```

## Public Analytics

Governed ED and laboratory turnaround metrics from the published pipeline, on the de-identified MIMIC-IV open sample:


| Page | What it answers |
|---|---|
| **Executive Overview** | How long ED stays and lab results take, and where the sample falls against illustrative targets |
| **ED Flow** | Length of stay by acuity, arrival mode and disposition; distribution, spread and milestones |
| **Laboratory Performance** | STAT vs routine, care units, tests, collection hour, distribution and spread |
| **Workflow Bottlenecks** | Where measurable time accumulates across ED and lab stages |
| **Data Quality & Pipeline** | Lineage, source reconciliation, exclusion accounting and the real data-quality findings |
| **Ask H-Analyze** | Questions such as *"Which lab priority has longer turnaround time?"*, with the evidence behind every number |

More screenshots: [ED Flow, filtered to ESI 2](docs/screenshots/ed-flow-filtered.png) · [Laboratory Performance](docs/screenshots/laboratory-performance.png) · [Workflow Bottlenecks](docs/screenshots/workflow-bottlenecks.png) · [Data Quality & Pipeline](docs/screenshots/data-quality-pipeline.png) · [Ask H-Analyze](docs/screenshots/07-ask-h-analyze.png) · [phone](docs/screenshots/mobile-overview.png).

## Healthcare Data Workspace

**Analyze Your Data** lets a visitor run the H-Analyze method on their own laboratory turnaround or ED encounter file (CSV, XLSX or Parquet). The file is processed locally in this browser with DuckDB-Wasm and is not uploaded by H-Analyze.

1. **Data:** choose the workflow, select a file or a synthetic sample, and review the profile. Columns that look like personal information are detected, hidden and excluded.
2. **Mapping:** confirm what each column means. Suggestions come with a confidence and a reason. An ambiguous timestamp is never guessed: H-Analyze asks *"What does this timestamp represent?"*. Calendar trends are enabled only if the dates are confirmed as real operational dates.
3. **Quality:** every row is ready, flagged or excluded with a reason, and the counts reconcile.
4. **My Analysis:** an **Executive Summary** of 3–5 findings selected by documented rules (with a print-friendly view), then a dashboard generated from the workflow, measures and mapped categories, with medians and P90 computed from detail records. No target applies unless you enter a **User-provided target**. *Ask H-Analyze* answers about **My uploaded data** from approved workspace metrics, with evidence.

No login, no backend, no external AI model and nothing persisted: a refresh or *Clear workspace* forgets everything. Downloads contain aggregates and the mapping, never rows. Tested up to 1,000,000 CSV rows. Guide, limits and privacy design: [docs/workspace.md](docs/workspace.md) and [ADR-011](docs/adr/ADR-011-local-healthcare-data-workspace.md).

> H-Analyze's public application is intended for analytical evaluation. Do not use identifiable patient information or protected health information unless the environment has been appropriately reviewed and approved for that use.

## Why This Project Matters

- **Analytics you can audit.** Each number on screen traces back to a governed definition, a tested model and a reconciled population, and the Data Quality page shows that trail.
- **Real data, handled honestly.** The source is real, de-identified clinical data. Inconvenient records are flagged and counted, not quietly cleaned away.
- **Safe to publish.** Only aggregates leave the pipeline. Small groups are withheld, and an audit proves the withheld values cannot be recovered from other published numbers.
- **More than a dashboard.** The same governed layer serves the dashboard and Ask H-Analyze, so the two never disagree.

## Architecture

```text
open MIMIC sample files ──► checksum-verified download ──► DuckDB raw layer
   ──► dbt staging (typed, flagged) ──► linkage (admission, ED window, care unit, Pyxis)
   ──► shared event model (ED + lab specimen + lab result) ──► ONE config-driven TAT engine
   ──► dimensions + facts ──► ops marts (reconciliation, data-quality flags, pipeline status)
   ──► governed metric registry ──► controlled query engine (no SQL accepted)
   ──► disclosure-audited public snapshot ──► React dashboard on GitHub Pages
                                          └──► Ask H-Analyze: question → registered intent → evidence
```

H-Analyze runs in two execution modes:

| Mode | Engine | Data |
|---|---|---|
| **Published analytics** | Python + dbt + DuckDB at build time → static, disclosure-audited snapshot | Open MIMIC-IV sample |
| **Local workspace** | DuckDB-Wasm in a Web Worker in the visitor's browser (dbt does not run in the browser) | The visitor's own file, in memory only |

Details: [docs/architecture.md](docs/architecture.md) and the decision records in [docs/adr/](docs/adr/).

## Analytics Engineering

- **Layered dbt project:** sources → staging → intermediate linkage and event model → facts and dimensions → ops marts. 37 models, 14 seeds and 8 sources.
- **Dimensional model:** facts for TAT intervals, ED visits, lab specimens, lab results and workflow stages; conformed dimensions for acuity, priority, care unit, test, shift and more.
- **One interval engine:** every duration in every fact comes from a single seed-configured TAT engine with 9 definitions ([ADR-006](docs/adr/ADR-006-analytical-model.md)).
- **Median and P90 from detail:** computed at query time from eligible detail rows. Tests forbid storing them.
- **Governed metric registry:** 46 metrics and 25 dimensions declared once in [`analytics/metrics/`](analytics/metrics/), with targets, exclusions and limitations ([ADR-007](docs/adr/ADR-007-semantic-metrics-layer.md), [metric catalogue](docs/metrics.md)).
- **Honest timestamps:** only stages the source records are modelled. Hospital admission time is labelled a proxy, and Pyxis is medication *charting*, never "administration" ([ADR-003](docs/adr/ADR-003-supported-workflow-stages.md)).
- **No calendar trends:** MIMIC shifts dates per patient, so calendar analysis is blocked by a test ([ADR-002](docs/adr/ADR-002-time-and-calendar-semantics.md)).

## Dashboard & Ask H-Analyze

**Visualization chosen according to the analytical question.** Each chart answers one stated question, and its form follows from that question:
- KPI cards for headline values;
- column and horizontal bars for comparisons;
- stacked bars and donuts for composition;
- histograms and box plots for distributions;
- heatmaps for priority by collection hour;
- scatter plots for volume versus turnaround;
- funnels for population accounting;
- stage bars for workflow bottlenecks;
- tables for exact values.

Every chart has a table view, a "why this chart" note and hover detail with n and illustrative-target status. Clicking a category filters the page.

**Executive interpretation, by documented rules.** *Interpret this chart* opens a compact panel with:
- the key finding, its operational meaning and one decision consideration (investigate, compare, monitor, validate or review);
- the data reliability (Strong, Moderate or Limited, from documented thresholds);
- the limitations.

Every number in a statement is traced to the chart's governed result. Causal and hedging words are forbidden, and no language model is involved ([docs/interpretation.md](docs/interpretation.md)).

**Ask H-Analyze lets users ask natural-language questions about governed healthcare metrics.** It maps questions to approved analytical intents and evidence, rather than generating arbitrary SQL or querying raw healthcare records.
- **Evidence objects:** every number in an answer shows its metric, n, filter, data quality, source query and data tier.
- **Governed metrics only:** each intent is validated against the metric registry and bound to a published dashboard visual, with a "View this in…" link to it.
- **Disclosure control:** withheld groups are never shown, ranked or approximated.
- **Follow-up context:** questions like "What about P90?" build on the previous question, for the session only.
- **Methodology and data-quality questions:** for example "How are medians calculated?" or "Which data-quality issues were found?"
- **What it declines:** calendar, clinical and patient-level requests, each with a clear reason.
- **No generative model:** the parser is deterministic and registry-driven; nothing is sent to an AI service.

Why no free SQL, and how an LLM could be added later without weakening this: [docs/ask-h-analyze.md](docs/ask-h-analyze.md) and [ADR-010](docs/adr/ADR-010-ask-h-analyze.md).

## Data Quality & Governance

H-Analyze does not silently clean inconvenient records. The pipeline:
1. identifies each issue with a test;
2. flags or excludes the affected rows under a governed reason code;
3. reconciles counts (population = eligible + excluded by reason, enforced by a test);
4. shows the result on the Data Quality page.

Three real findings from the source data:

| Finding | What the pipeline does |
|---|---|
| **Admission id vs disposition:** 12.8% of ED stays with a hospital admission id are not marked ADMITTED, mostly observation stays discharged home | Kept as recorded and flagged. Admission-based measures use stays that are both ADMITTED and linked. |
| **Pyxis outside the ED stay:** 7.4% of stays with Pyxis rows have charting before arrival or after departure | Rows kept and flagged, but not used for the arrival-to-first-Pyxis milestone |
| **Negative arrival-to-admission:** 1 admitted stay has an admission time before ED arrival | Excluded from that one measure with reason `negative_duration`, and counted |

Every source row is reconciled from raw to staging: 112,440 rows, 0 lost. Public cells counting 1–10 records are withheld, together with any further cells that would let a withheld count be recovered. An exact audit proves it, and an independent scan of the built site rejects identifiers, timestamps and small cells ([ADR-008](docs/adr/ADR-008-public-disclosure-control.md)).

## Technology

Python 3.13 · SQL · dbt-core 1.12 with dbt-duckdb · DuckDB · DuckDB-Wasm · SheetJS · hyparquet · uv · pytest · React 19 · TypeScript · Vite · ECharts · Vitest · Playwright · GitHub Actions · GitHub Pages. Versions are pinned in `uv.lock`, `analytics/dbt/package-lock.yml` and `web/package-lock.json` ([ADR-005](docs/adr/ADR-005-analytics-toolchain.md)).

## Testing

- **dbt:** generic, singular and unit tests run on every build. Three real warnings are kept visible on purpose.
- **pytest:** covers the pipeline, the governed query layer and the disclosure audit, on synthetic fixtures with exact expected values and on the open sample.
- **Frontend:** unit and data-consistency tests (Vitest), plus browser tests at 1440, 1024, 820 and 390 px (Playwright).
- **Ask H-Analyze:** a golden question set pins the chosen intent and evidence for each question, never the prose.
- **Healthcare Data Workspace:** the real DuckDB-Wasm engine runs in the unit tests, with hand-computed statistics (including a proof that no median is a median of medians), every quality reason code and Ask intents. The browser tests intercept every network request to prove a selected file's contents never leave the page.
- **Analytical assurance:** every calculation is defined in a versioned statistical contract and recomputed by an independent Python reference implementation that shares no code, SQL or database engine with either pipeline. Both engines are compared with it on hand-derived golden files, CSV/XLSX/Parquet copies and 60 seeded randomized datasets, with invariants. The build publishes the result as `analytical_assurance.json` and deploys nothing if a comparison fails ([docs/assurance.md](docs/assurance.md), [ADR-012](docs/adr/ADR-012-analytical-assurance-and-interpretation.md)).
- **CI:** runs on Linux and Windows with no secrets. The site deploys only after CI passes and its own tests and public-safety scan succeed.

The live site's **About & technical proof** dialog (Technical proof tab) shows the test and pipeline counts, and the analytical assurance results, from the build that produced it.

<details>
<summary><strong>Run it yourself</strong> (Windows, macOS or Linux)</summary>

Requirements: [uv](https://docs.astral.sh/uv/getting-started/installation/) and Git. No credentials, Docker or database server.

```bash
git clone https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq.git
cd h-analyze-by-probesyq
uv sync                          # Python 3.13 and pinned dependencies
uv run h-analyze build           # download → verify SHA-256 → DuckDB → dbt build → reconcile
uv run pytest
```

Dashboard (Node 22+):

```bash
uv run h-analyze export-dashboard    # public snapshot into generated/dashboard (gitignored)
cd web && npm ci && npm run snapshot
npm run dev                          # http://localhost:5173/h-analyze-by-probesyq/
npm test && npm run build && npx playwright test
```

| Command | What it does |
|---|---|
| `uv run h-analyze reconcile` | Trace source → staging → population → eligible / excluded |
| `uv run h-analyze metrics list \| validate \| docs` | List, validate or document the governed metrics |
| `uv run h-analyze query --metric tat_median_minutes --tat-definition LAB_COLLECT_TO_FIRST_RESULT --by lab_priority --compare-to-target` | One governed request (`--json`, `--public`, `--show-sql`) |
| `uv run h-analyze export-dashboard` | Write the disclosure-audited public snapshot |
| `uv run h-analyze scan-public <dir>` | Independent public-safety scan |
| `uv run h-analyze ask validate \| list` | Validate or list the Ask H-Analyze intents |
| `uv run h-analyze check-leaks` | Repository data-leak guard |

> **Windows + OneDrive tip:** if `uv sync` reports "Access is denied", put the environment outside the synced folder, e.g. `set UV_PROJECT_ENVIRONMENT=%LOCALAPPDATA%\h-analyze\.venv`.

</details>

## Data Source & Responsible Use

- **Open data only:** the public build uses the openly accessible [MIMIC-IV Clinical Database Demo](https://doi.org/10.13026/dp1f-ex47) and [MIMIC-IV-ED Demo](https://doi.org/10.13026/jzz5-vs76) datasets (v2.2, 100 patients), downloaded from PhysioNet at build time. No source data is stored in this repository, and test fixtures are synthetic.
- **Aggregates only:** the browser receives disclosure-controlled aggregate tables. There are no patient-level rows, identifiers, timestamps or drill-down.
- **A public sample:** results describe this sample, not hospital-wide performance or a benchmark, and every target is an illustrative target, not a clinical standard.
- **Your own data in the workspace** is processed locally in your browser and is not uploaded, stored or sent to an AI service. The public application is intended for analytical evaluation, not for identifiable patient information.
- **Credentialed MIMIC data** stays on the builder's machine under the PhysioNet Data Use Agreement, and is never sent to GitHub, CI, hosting or any AI service ([data policy](docs/data-policy.md)).

> Contains information from [MIMIC-IV-ED Demo](https://doi.org/10.13026/jzz5-vs76) (v2.2) and [MIMIC-IV Clinical Database Demo](https://doi.org/10.13026/dp1f-ex47) (v2.2), which is made available here under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/).

## Documentation

| Document | Contents |
|---|---|
| [Case study](docs/recruiter-case-study.md) | The project story in a 3–5 minute read |
| [60-second walkthrough](docs/h-analyze-walkthrough.md) | A guided walkthrough of the live application |
| [Architecture](docs/architecture.md) | Layers, build targets, repository layout, event model |
| [Metric catalogue](docs/metrics.md) | Every governed metric (generated from the registry) |
| [Analytical API contract](docs/analytical-api-contract.md) | Request, result, disclosure and tier semantics |
| [Dashboard requirements](docs/dashboard-requirements.md) | Pages, chart-to-question matrix, colour system, cross-filtering |
| [Ask H-Analyze](docs/ask-h-analyze.md) | Supported questions, evidence grounding, declines, why no free SQL |
| [Healthcare Data Workspace](docs/workspace.md) | Analyze Your Data: files, mapping, quality rules, metrics, privacy, performance |
| [Analytical assurance](docs/assurance.md) | Statistical contract, independent reference, golden and differential tests, data reliability framework |
| [Executive interpretation](docs/interpretation.md) | Interpretation rules, language, decision considerations, Executive Summary |
| [Executive presentation](docs/executive-presentation.md) | Board-facing hierarchy, chart card anatomy, duplicate-control rule |
| [Data policy](docs/data-policy.md) | Open vs credentialed data, disclosure control, AI data rule |
| [Decision records](docs/adr/) | ADR-001 to ADR-012 |
| [Master blueprint](docs/master-blueprint.md) · [Dataset selection](docs/dataset-selection.md) | The original plan and dataset evaluation |

## About the Builder

H-Analyze is a ProbeSyQ product by **Munyaradzi Chinorumba**. Munyaradzi holds a Master of Science in Healthcare Technology and brings a background in Medical Laboratory Sciences. H-Analyze sits alongside [Signal by ProbeSyQ](https://github.com/chinorumbam2000-ux/signal-by-probesyq) (interoperability and outbreak intelligence) and [ResolveDesk by ProbeSyQ](https://github.com/chinorumbam2000-ux/resolvedesk-by-probesyq) (healthcare application support) in the [Healthcare Technology Portfolio](https://chinorumbam2000-ux.github.io/healthcare-technology-portfolio/).

The code is public for review and reproducibility. No open-source license has been granted; see [NOTICE.md](NOTICE.md). ProbeSyQ™ and H-Analyze by ProbeSyQ™ are trademarks claimed by their owner (unregistered; ™ only).
