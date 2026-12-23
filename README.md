# H-Analyze by ProbeSyQ

**Healthcare Analytics Engineering & Decision Intelligence**

[![CI](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq/actions/workflows/ci.yml/badge.svg)](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq/actions/workflows/ci.yml)
[![Pages](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq/actions/workflows/pages.yml/badge.svg)](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq/actions/workflows/pages.yml)

## Try H-Analyze Live

**[chinorumbam2000-ux.github.io/h-analyze-by-probesyq](https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/)** is free, needs no login and opens straight on the dashboard.

Explore healthcare turnaround-time analytics built from a tested dbt/DuckDB pipeline using real open MIMIC demo data:

- **Executive Overview:** ED length of stay, lab first-result time and demo-target status at a glance.
- **ED Flow:** length of stay by acuity, arrival mode and disposition, distribution, spread and milestones.
- **Laboratory Performance:** STAT vs routine, care units, tests, collection hour, distribution and spread.
- **Workflow Bottlenecks:** where measurable time accumulates. Stage means add up; medians do not.
- **Data Quality & Pipeline:** lineage, source reconciliation, exclusion accounting and the three real data-quality findings.
- **Ask H-Analyze:** plain-English questions such as *"Which lab priority has longer turnaround time?"*, answered from the same governed results, with the evidence behind every number: metric, n, data quality, source query and tier.

[![H-Analyze Executive Overview](docs/screenshots/executive-overview.png)](https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/)

More screenshots: [ED Flow, filtered to ESI 2](docs/screenshots/ed-flow-filtered.png) · [Laboratory Performance](docs/screenshots/laboratory-performance.png) · [Workflow Bottlenecks](docs/screenshots/workflow-bottlenecks.png) · [Data Quality & Pipeline](docs/screenshots/data-quality-pipeline.png) · [phone](docs/screenshots/mobile-overview.png) · [Ask H-Analyze](docs/screenshots/07-ask-h-analyze.png).

The tier is shown on every page: **Open MIMIC demo · Illustrative sample**. It is an interactive analytical dashboard: a static recruiter demo backed by reproducible governed analytics. It is not a clinical system and gives no clinical advice. Its technical-proof panel lists the build's own test and pipeline counts.

H-Analyze transforms healthcare operational data through tested analytical models and governed metrics into interactive dashboards and evidence-grounded decision support. The flagship use case is **turnaround-time (TAT) analytics** for emergency department and laboratory workflows, built on real de-identified clinical data from MIMIC.

> **Current phase: 6, Ask H-Analyze.** Built and passing:
>
> - the data pipeline and event model;
> - one TAT interval engine, with 9 definitions;
> - ED, lab and stage facts, demo targets and data-quality flags;
> - a governed metric registry and a controlled query engine (no SQL accepted);
> - **complementary disclosure control** with an exact audit ([ADR-008](docs/adr/ADR-008-public-disclosure-control.md));
> - five dashboard data products with pre-computed, audited filter slices;
> - the **React dashboard**, rebuilt from source and deployed by CI to GitHub Pages ([ADR-009](docs/adr/ADR-009-static-dashboard-delivery.md));
> - **Ask H-Analyze**, grounded natural-language analytics: questions map to registered intents over the published, disclosure-protected results, and every number is an evidence object. No LLM, no text-to-SQL, no server ([ADR-010](docs/adr/ADR-010-ask-h-analyze.md), [docs/ask-h-analyze.md](docs/ask-h-analyze.md)).

## What the model does

```text
open MIMIC demo files ──► checksum-verified download ──► DuckDB raw layer
   ──► dbt staging (typed, flagged) ──► linkage (admission, ED window, care unit, Pyxis)
   ──► shared event model (ED + lab specimen + lab result) ──► ONE config-driven TAT engine
   ──► dimensions + facts (TAT, ED visits, lab specimens, lab results, workflow stages)
   ──► ops marts (reconciliation funnel, DQ flags, pipeline status) ──► tests + docs
   ──► governed metric registry ──► controlled query engine ──► data products
   ──► disclosure-audited public snapshot ──► React dashboard (GitHub Pages)
                                          └──► Ask H-Analyze: question → registered intent → evidence objects
```

- **Reproducible from source.** One command downloads the open demos from PhysioNet, checks them against pinned SHA-256 values, rebuilds DuckDB from scratch and runs every model and test.
- **Honest timestamps.** Only stages the source actually records are modelled:
  - ED arrival, departure and the hospital-admission time, labelled as a *proxy*;
  - lab collection and result *available in the lab system*;
  - Pyxis medication *charting*, never called "administration".

  MIMIC has no triage, verification or interface times, and the project says so ([ADR-003](docs/adr/ADR-003-supported-workflow-stages.md)). Because MIMIC shifts dates per patient, calendar trends are blocked by a test ([ADR-002](docs/adr/ADR-002-time-and-calendar-semantics.md)).
- **One definition drives every number.** All durations in all facts come from one interval engine configured by seeds ([ADR-006](docs/adr/ADR-006-analytical-model.md)). Medians and P90s are always computed at query time from detail rows; tests forbid storing them.
- **Governed results only.** Every metric, dimension, target and disclosure rule is declared once in [`analytics/metrics/`](analytics/metrics/) ([ADR-007](docs/adr/ADR-007-semantic-metrics-layer.md)). The query engine compiles parameterized DuckDB SQL from that registry, rejects calendar requests (dates are shifted), invalid metric/dimension pairs and unknown values, and returns each number with its n, definition, target status, quality context, tier label and limitations. Callers cannot send SQL.
- **Questions without free SQL.** Ask H-Analyze maps each question to one of the registered intents in [`analytics/ask/`](analytics/ask/). Each intent is validated against the metric registry and bound to one published dashboard visual. It handles synonyms, modest typos, follow-ups and ambiguity. It declines calendar, clinical, patient-level and SQL requests, and never reveals, ranks or approximates a withheld group. Answers state only published evidence displays, and the public-safety scan checks every evidence object against a shown cell.
- **No silent data loss.** Bad rows are kept and flagged with controlled reason codes. Every workflow is accounted for: population = eligible + excluded by reason, and a test enforces it.
- **Configuration, not hard-coding.** Version-controlled seeds hold:
  - TAT definitions, populations and the source-to-canonical event map;
  - workflow pathways and stages, and demo targets;
  - reason codes, scope rules and dimension domains.
- **Small groups stay private.** Public cells counting 1–10 records are withheld. Further cells are withheld until no withheld count can be recovered from totals, other views or filtered slices, and an exact linear-algebra audit proves it ([ADR-008](docs/adr/ADR-008-public-disclosure-control.md)). An independent scan of the built site rejects identifiers, timestamps, clinical values and small cells.
- **Tested.** dbt models, seeds, generic, singular and unit tests run on every build. Pytest covers the pipeline, the analytics layer and the disclosure audit end to end, on synthetic fixtures with exact expected values and on the demo. The dashboard has unit, data-consistency and browser tests at four viewports; Ask H-Analyze has a golden set of 91 questions (intent and evidence pinned, never prose) checked on every build. CI runs on Linux and Windows with no secrets. The live site's technical-proof panel shows the counts from the build that produced it.

Demo result (illustrative, 100-patient open demo):

| TAT definition | Population | Eligible | Median / P90 (min) |
|---|---|---|---|
| ED length of stay | 222 stays | 222 | 350.5 / 943.2 |
| ED arrival → hospital admission time (proxy) | 150 admitted stays | 149 | 255 / 613.6 |
| Hospital admission time → ED departure (boarding proxy) | 150 admitted stays | 150 | 79 / 143.5 |
| ED arrival → first lab collection | 203 stays with an ED lab | 203 | 50 / 177.8 |
| ED arrival → first Pyxis medication charting | 175 stays with Pyxis charting | 175 | 113 / 305.6 |
| Lab collection → first result available | 11,122 specimens | 9,202 | 66 / 173 |
| Lab collection → last result available | 11,122 specimens | 9,003 | 74 / 304 |
| Lab collection → result available, per test | 107,727 results | 97,406 | 70 / 189 |

Every exclusion is counted by reason. The full list is in [docs/metrics.md](docs/metrics.md).

## Quick start (Windows, macOS or Linux)

Requirements: [uv](https://docs.astral.sh/uv/getting-started/installation/) and Git. uv installs Python 3.13 if needed. No credentials, Docker or database server are required.

```bash
git clone https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq.git
cd h-analyze-by-probesyq
uv sync                         # Python 3.13 + pinned dbt-core 1.12.8, dbt-duckdb 1.12.0, DuckDB 2.0.1
uv run h-analyze build          # download open demos → verify SHA-256 → DuckDB → dbt deps + build → reconcile
uv run pytest                   # Python + end-to-end fixture tests (+ demo checks once built)
```

| Command | What it does |
|---|---|
| `uv run h-analyze download` | Download the open demo files only (cached; verified against `data/source_manifest.yml`) |
| `uv run h-analyze verify` | Re-verify local files' checksums |
| `uv run h-analyze build [--target fixtures]` | Full rebuild of the demo (default) or synthetic-fixture warehouse |
| `uv run h-analyze dbt -- <args>` | Any dbt command against the warehouse, e.g. `-- debug`, `-- test --select staging`, `-- docs generate` |
| `uv run h-analyze reconcile` | Trace source → staging → workflows → population → eligible / excluded, fact grain and DQ flags |
| `uv run h-analyze docs` | Generate dbt docs locally into `analytics/dbt/target/` (never deployed) |
| `uv run h-analyze check-leaks` | Repository data-leak guard (also runs in CI) |
| `uv run h-analyze metrics list \| validate \| docs` | List governed metrics and dimensions; validate the registry (and against the warehouse); regenerate registry-derived doc sections |
| `uv run h-analyze query --metric tat_median_minutes --tat-definition LAB_COLLECT_TO_FIRST_RESULT --by lab_priority --compare-to-target` | One governed request (`--json` for the full result contract, `--public` for disclosure rules, `--show-sql` for the compiled parameterized SQL) |
| `uv run h-analyze product executive_overview` | Compute one dashboard data product |
| `uv run h-analyze export-dashboard` | Write the public static snapshot to `generated/dashboard/` (aggregates only, primary + complementary suppression, audited; gitignored, never committed) |
| `uv run h-analyze scan-public <dir>` | Independent public-safety scan of a snapshot or the built site |
| `uv run h-analyze ask validate \| list` | Validate the Ask H-Analyze intent registry, lexicon and golden questions against the metric registry; list the intents |

**Dashboard (optional, Node 22+):**

```bash
uv run h-analyze export-dashboard   # after `uv run h-analyze build`
cd web && npm ci
npm run snapshot                    # copy generated/dashboard into web/public/data (gitignored)
npm run dev                         # http://localhost:5173/h-analyze-by-probesyq/
npm test && npm run build && npx playwright test
```

The warehouse is written to `warehouse/h_analyze_demo.duckdb` (gitignored).

> **Windows + OneDrive tip:** sync clients can lock files inside `.venv`. If `uv sync` reports "Access is denied", put the environment outside the synced folder, e.g. `set UV_PROJECT_ENVIRONMENT=%LOCALAPPDATA%\h-analyze\.venv`.

## Tool versions

Python 3.13 · uv 0.13 · dbt-core 1.12.8 · dbt-duckdb 1.12.0 · DuckDB 2.0.1 · dbt_utils 1.4.2 · pytest 9.2.0 · ruff 0.17.8. Pinned in `uv.lock` and `analytics/dbt/package-lock.yml`. The reasoning, including why dbt v2 is deferred, is in [ADR-005](docs/adr/ADR-005-analytics-toolchain.md).

## Documentation

| Document | Contents |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Layers, build targets, repository layout, event model |
| [docs/metrics.md](docs/metrics.md) | Governed metric catalogue (generated from the registry): calculations, sources, dimensions, exclusions, limitations, targets |
| [docs/analytical-api-contract.md](docs/analytical-api-contract.md) | Request, result, errors, disclosure and tier semantics of the governed query layer |
| [docs/dashboard-requirements.md](docs/dashboard-requirements.md) | Dashboard spec: pages, visual forms, chart-to-question matrix, colour system, cross-filtering, static recruiter strategy |
| [docs/ask-h-analyze.md](docs/ask-h-analyze.md) | Ask H-Analyze: supported questions, architecture, evidence grounding, disclosure safety, declines, why no free SQL, future LLM option |
| [docs/data-policy.md](docs/data-policy.md) | Open vs credentialed data handling, disclosure control, AI data rule |
| [docs/adr/](docs/adr/) | Architecture decisions ADR-001 to ADR-010 |
| [docs/dataset-selection.md](docs/dataset-selection.md) | Phase 1 dataset evaluation (v1.1) |
| [docs/master-blueprint.md](docs/master-blueprint.md) | Product blueprint (amended by the ADRs) |

## Data and attribution

The public build uses **only open data**, downloaded from PhysioNet at build time. No source data is stored in this repository. Test fixtures are synthetic.

> Contains information from [MIMIC-IV-ED Demo](https://doi.org/10.13026/jzz5-vs76) (v2.2) and [MIMIC-IV Clinical Database Demo](https://doi.org/10.13026/dp1f-ex47) (v2.2), which is made available here under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/).

Credentialed MIMIC data, when used in later phases, stays on the builder's machine under the PhysioNet Data Use Agreement. Only disclosure-controlled aggregates are ever published ([data policy](docs/data-policy.md)). H-Analyze is not clinical decision support and makes no clinical recommendations.

## Roadmap

1. ~~Blueprint and dataset selection~~
2. ~~Repository and analytics foundation~~
3. ~~Analytical model: dimensions, ED/lab facts, admission linkage, care units, stage durations, targets~~
4. ~~Governed analytics layer: metric registry, controlled query engine, API contract, dashboard data products, public snapshot~~
5. ~~Public recruiter dashboard: complementary disclosure control, React dashboard, GitHub Pages~~
6. ~~**Ask H-Analyze**: grounded natural-language analytics over the governed, published results~~ ← *you are here*
7. Live analytics provider and hardening of the public demo
8. Generalization: second dataset, uploads

## Ownership

H-Analyze is a ProbeSyQ product by Munyaradzi Chinorumba. The code is public for review and reproducibility. No open-source license has been granted; see [NOTICE.md](NOTICE.md).
