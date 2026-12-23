# Ask H-Analyze

Ask H-Analyze lets anyone ask plain-English questions about the governed healthcare metrics in the public demo, with no login, key or setup. Every number in an answer comes from an approved evidence object: a shown, disclosure-protected cell of the same governed result that the dashboard publishes.

It is a **deterministic semantic question layer**, not a chatbot and not a clinical assistant. It uses no language model, no text-to-SQL and no server. The decision record is [ADR-010](adr/ADR-010-ask-h-analyze.md).

- [What it answers](#what-it-answers)
- [How a question is answered](#how-a-question-is-answered)
- [Evidence grounding](#evidence-grounding)
- [Disclosure safety](#disclosure-safety)
- [Unsupported and declined questions](#unsupported-and-declined-questions)
- [Follow-ups and session context](#follow-ups-and-session-context)
- [Why there is no free SQL](#why-there-is-no-free-sql)
- [Future LLM option](#future-llm-option)
- [Files, extension and tests](#files-extension-and-tests)

---

## What it answers

Questions map to **registered intents** (`analytics/ask/intents.yml` and `analytics/ask/knowledge.yml`). An analytical intent is bound to one published dashboard visual. A knowledge intent is documented methodology whose numbers are filled in from evidence.

| Question class | Examples | Answer form |
|---|---|---|
| Metric lookup | What is the median ED length of stay? · What's the P90 ED LOS? | One figure with n and illustrative-target status; no chart |
| Comparison | Which lab priority has longer turnaround time? · Do ambulance arrivals stay longer than walk-ins? | Ordered groups as bars, with n and status |
| Ranking | Which care units have the longest lab TAT? · Which lab tests take the longest? | Horizontal bars, top groups, withheld groups listed separately |
| Target performance | What share of routine labs meet the illustrative target? · Which categories are outside the illustrative target? | Share meter or per-group status |
| Distribution | Is ED LOS heavily skewed? · How variable is laboratory TAT? | P10, P25, median, P75 and P90 from the published box plot |
| Workflow bottleneck | Where does admitted-patient ED time accumulate? · Which stage contributes most to the lab pathway? | Stage split of mean pathway time: "Most measurable elapsed time occurs in …" |
| Data quality | Which data-quality issues were found? · Were any source rows lost? · How many lab workflows were excluded and why? | Findings, reconciliation, exclusion counts by reason, test counts |
| Coverage and availability | How many ED stays have usable laboratory timing? · How many workflows have every stage measured? | Coverage shares and complete-path counts |
| Methodology | How are medians calculated? · Why aren't medians added across stages? · How is the public demo protected? | Documented method, with live numbers from evidence |
| Interpretation | Interpret this analysis · What does this chart mean? · What should I pay attention to? · What is the most important finding? · What should leadership investigate? | Rule-based statements from the chart interpretations ([interpretation.md](interpretation.md)), each number with its evidence; "this chart" is the previous answer's chart |

The page has nine clickable starter questions across ED, lab, bottlenecks, targets, data quality, calendar policy and methodology: six are shown first and the rest sit under "More questions to try".

**Worked example.** *"Which lab priority has longer turnaround time?"*

1. The question resolves to intent `lab_tat_by_priority`, with statistic median and definition collection → first result.
2. The intent reads the published `lab_performance/lab_first_last_by_priority` result.
3. On the open demo snapshot the answer is: *Routine has a longer median lab collection to first result available (79.0 min) than STAT (59.0 min).*
4. It shows both bars with n and illustrative-target status, the interpretation, the limitation, and a "View this in Laboratory Performance" link.

The numbers are read from the snapshot at answer time, never written in code or YAML. A rebuilt snapshot changes them automatically.

### Natural language it handles

- **Synonyms**: ER, A&E and emergency department; TAT, turnaround and how long; ward, unit and department; haematology and hematology; typical and median; slowest and longest; ninetieth percentile and P90.
  - Context-dependent words resolve by domain: "priority" means acuity for ED questions and lab priority for lab questions.
- **Modest typos**: "medain", "turn aroud", "labrotory".
  - A word is corrected only when it is at least 5 letters long, at most one edit away (two for 8+ letters), and every closest vocabulary word means the same thing.
  - The correction must land inside a recognised phrase.
  - Common words are never corrected.
  - Each answer shows what was read ("Read as: "medain" → "median"").
- **Follow-ups**: "What about P90?", "And for ESI 2?", "What about by acuity?", "And for the lab?", "Which one is slower?" (see [Follow-ups](#follow-ups-and-session-context)).
- **Ambiguity**: when two intents fit equally well, Ask H-Analyze asks which one was meant instead of guessing. "Where does measurable time accumulate?" offers the ED and lab pathways.

## How a question is answered

```text
question
  → normalise (lower case, punctuation, plurals) → safe typo correction
  → longest-phrase match against the lexicon → concepts and dimension values
  → guards (clinical, patient-level, SQL, reveal-withheld, calendar) → decline if any fires
  → merge with session context when it is a follow-up
  → score registered intents (required concepts, dimension fit, statistic and definition offered)
       → clarify when the top two are within the margin
  → choose statistic, TAT definition, groups and page-filter slice
       (each must be offered by the intent, and so by the published visual)
  → load only that visual's evidence file (ask/evidence/<product>/<visual>.json)
  → compose the answer from evidence objects: Answer · Evidence · Interpretation · Limitation
  → small visual from the same evidence, deep link to the dashboard page and visual
```

- Everything runs in the browser (`web/src/ask/`).
- The page is a separate bundle that loads only when someone opens Ask H-Analyze.
- It fetches `ask/registry.json` once, then only the evidence files its answers need. It never loads the whole dashboard.

Each answer carries two collapsible explanations:

- **How H-Analyze interpreted this question**: intent key, question class, metric key, TAT definition, dimension, filters, source query id, whether context was used, and the recognised terms.
- **How H-Analyze answered**: the steps from intent to published result to evidence, including how many withheld cells were left out.

No SQL and no rows are shown, because none exist on the public site.

### Interface

- **Layout.** The conversation is on the left and the evidence panel on the right. Below 1000 px, each answer's evidence collapses under the answer.
- **Data tier.** The badge "MIMIC-IV Open Sample · Public Analytics" is shown in the conversation and in the evidence.
- **Visuals.** Small visuals are drawn only when they add something. A single figure gets no chart.
  - Comparisons and rankings use bars.
  - Bottlenecks use a stage split.
  - Target shares use a meter.
- **Status.** Target status is always written as text with an icon, never colour alone.
- **"View this in <page>".** The link opens the dashboard page with the page filter applied, then scrolls to the visual, focuses it and highlights it (`#/lab?lab_category=Hematology&focus=lab_by_category`).
- **Accessibility.**
  - The input is labelled, and Enter sends.
  - Focus stays in the input after each question.
  - New answers are announced in a polite live region.
  - The evidence panel uses headings.
  - Bar charts are text lists with decorative bars.

## Evidence grounding

An evidence object (`analytics/evidence.py`) is one shown cell of a governed result:

| Field | Meaning |
|---|---|
| `metric`, `value`, `display`, `unit` | Registered metric key, published value and its display text |
| `dimensions`, `dimension_values` | Group labels and codes (empty for a headline figure) |
| `filters` | The page-filter slice it came from, if any |
| `sample_size`, `stability` | n, and whether it is below the display minimum (shown as unstable) |
| `comparison` | Target code, threshold and status when the result compares with a target |
| `quality_context` | Population, eligible, excluded, exclusion rate and flagged counts of the measure (protected displays) |
| `limitations` | The result's metric, definition and tier limitations |
| `data_tier` | "MIMIC-IV Open Sample · Public Analytics" |
| `source_query_id` | The governed request that produced the published result |

Grounding rules:

1. **Numbers only from evidence.**
   - The composer states a number only as an evidence object's `display` or `sample_size`, a target threshold from its `comparison`, or a named public snapshot count (e.g. dbt tests passed, the minimum cell size).
   - It forms no difference, ratio, average or estimate.
   - Groups are only ordered by their published values.
2. **Knowledge text has no digits.**
   - Methodology answers fill numbers through placeholders such as `{ev:workflow_bottlenecks/ed_stage_mean:stage_share_of_path_time|workflow_stage=…}` or `{meta:withheld_cells}`.
   - `h-analyze ask validate` rejects any hard-coded number in answer text. Only percentile names such as P90 and ADR numbers are allowed.
3. **Every placeholder must resolve to a published visual and metric.** The validator checks this against the products.
4. **Tests pin it.** The golden tests fail if any number in an answer's text is not an evidence display, an n, a target threshold or listed metadata.
5. **Causality guardrail.**
   - For comparisons, "why" questions get the observed pattern plus: *"This shows an observed difference in the MIMIC-IV open sample. H-Analyze has no staffing, workload or process data, so it cannot say what causes the difference."*
   - Bottlenecks are worded as "Most measurable elapsed time occurs in …".
   - The volume-versus-turnaround scatter carries "Correlation does not establish causation".
   - "Why were rows excluded?" is a data-quality question, not a causal one, and is answered from the exclusion reasons.

## Disclosure safety

Ask H-Analyze reads **the same disclosure-controlled surface** as the dashboard ([ADR-008](adr/ADR-008-public-disclosure-control.md)):

- The export assembles every page and slice, protects them as one unit with complementary suppression and the exact audit, and only then takes evidence objects from the protected results. No unprotected aggregate is published for Ask H-Analyze.
- A withheld cell (primary or complementary) **produces no evidence object**. It is published only as `{metric, dimensions, dimension_values, status: "suppressed", display: "Suppressed"}`, so the answer can name the group without a value, an n or a position.
- **Rankings never include withheld groups.** They are listed after the ranking: "Withheld under the public small-cell disclosure policy, and not ranked: ESI 4, Not recorded."
- Asking for a withheld group gives exactly *"This result is withheld under H-Analyze's public small-cell disclosure policy."* plus a broader grouping (all records).
- Asking to estimate, approximate or derive a withheld value is declined.
- The independent public-safety scan (`h-analyze scan-public`) cross-checks **every evidence object against a shown published cell**: same query id, grouping, metric, value and n. It also fails if an unavailable-cell entry carries any number.

## Unsupported and declined questions

| Question | Response |
|---|---|
| Calendar: weekday, weekend, month, year, "last month", trends over dates | "MIMIC dates are shifted, so H-Analyze does not provide calendar-based trend analysis for this dataset." It explains why and suggests hour of day, shift, acuity, lab priority, arrival mode, care unit, lab category and disposition ([ADR-002](adr/ADR-002-time-and-calendar-semantics.md)) |
| Clinical advice: diagnosis, treatment, medication | Declined: an operational analytics demo, not a clinical system |
| Patient- or row-level: ids, lists of patients, raw rows, exports | Declined: the public demo publishes aggregates only |
| SQL: "write SQL", "run a query" | Declined: questions map to registered metrics, never SQL |
| Reveal a withheld value | Declined, with the disclosure sentence |
| A topic with no governed metric: mortality, cost, staffing, diagnoses, readmissions | "H-Analyze has no governed metric for … in this demonstration, so it will not estimate one." |
| Anything else | A scope statement and suggested questions |
| Ambiguous | A clarification listing the matching intents as buttons |

## Follow-ups and session context

- After an analytical answer, the session keeps the intent, concepts, statistic, TAT definition, dimension values and groups.
- A short question with no new domain (up to 7 words), or one starting with a follow-up cue ("what about", "and for", "how about"…), is merged with that context:
  - A new statistic, definition, dimension or direction replaces the old one of the same kind.
  - A new dimension or value replaces the old values.
  - A new domain ("And for the lab?") drops the old domain's concepts.
- Answers that used the context are marked "Follow-up · used the previous question".
- Declines, clarifications and methodology answers keep the previous context, so "What about P90?" still refers to the last analytical question.
- The context lives **in memory only**. It survives moving between dashboard pages and is gone after a refresh or **Clear conversation**. Nothing is stored in the browser or sent anywhere, and there are no accounts.

## Why there is no free SQL

- **Correctness.** A governed metric has one definition: its eligibility, quantile method and minimum n live in the registry. Generated SQL would re-derive metrics and drift from the dashboard.
- **Disclosure.** Free queries over patient-derived data can reconstruct withheld cells by differencing. The public surface is a fixed, audited set of results, and Ask H-Analyze cannot leave it.
- **No rows to query.** The public site has no database and no row-level data, by design ([ADR-009](adr/ADR-009-static-dashboard-delivery.md)).
- **Reproducibility.** The same question on the same snapshot always gives the same answer, which the golden tests pin.

Text-to-SQL could only ever be evaluated in a **sandboxed developer mode** against the fixture or demo warehouse, with the registry as the allow-list. It will never be part of the public recruiter mode.

## Future LLM option

Not built. A constrained model could later improve paraphrase coverage or wording, under these conditions:

- It runs behind a server that holds the key. Keys never go in the frontend.
- It receives only the question and public evidence objects, never rows, and never credentialed MIMIC data ([ADR-004](adr/ADR-004-data-handling-and-public-demo-policy.md)).
- It returns an intent key and wording that are **validated against this registry**. An unknown key or an ungrounded number is rejected, and the deterministic answer is shown instead.

## Files, extension and tests

| Path | Role |
|---|---|
| `analytics/ask/lexicon.yml` | Concepts (domains, measures, statistics, definitions, dimensions, cues, guards, unsupported topics) with phrases and implications; dimension-value aliases; follow-up cues |
| `analytics/ask/intents.yml` | Question classes, starters and analytical intents bound to published visuals |
| `analytics/ask/knowledge.yml` | Data-quality and methodology intents with placeholder-only numbers; standard responses |
| `analytics/ask/golden_questions.yml` | 91 golden questions: 79 single questions and 6 follow-up conversations |
| `src/h_analyze/analytics/ask.py` | Loading, static validation (`h-analyze ask validate`, also run by `metrics validate`), evidence bundling at export |
| `web/src/ask/` | `normalize`, `parse`, `resolve`, `compose`, `engine`, `session` |
| `web/src/pages/Ask.tsx`, `web/src/components/AskParts.tsx` | The page, answer visuals and evidence panel |

**Adding a question.**

1. Add an intent bound to a published visual, using metrics and dimensions that visual already requests.
2. Add any new phrases to the lexicon.
3. Add golden questions.
4. Run `h-analyze ask validate` and the tests.

If no visual publishes the needed result, the change belongs in the dashboard products first, under the same disclosure control.

**Tests.**

- **Python** (`tests/test_ask.py`):
  - registry validity;
  - refusal of unknown metrics, concepts, visuals, placeholders and hard-coded numbers;
  - no evidence for withheld cells;
  - the scanner catching planted evidence (wrong value or n, a withheld value, an unpublished result, an unpublished total) and numbers in unavailable entries;
  - the fixture export publishing the registry and safe evidence.
- **Vitest** (`web/tests/unit/ask.test.ts`):
  - normalisation, typo safety and the closed vocabulary;
  - guards and the causality flag;
  - ranking with primary and complementary withheld cells;
  - the withheld answer and evidence mapping;
  - session clear;
  - deep-link routing.
- **Golden questions** (`web/tests/unit/ask.golden.test.ts`):
  - Interpretation is checked straight from the YAML in every frontend run.
  - Grounded answers are checked on the exported snapshot in CI (open-demo job) and in the Pages build: evidence displays, top group, withheld groups, causality guardrail, and no ungrounded number in any answer or starter.
- **Playwright** (`web/tests/e2e/ask.spec.ts`, at 1440, 1024, 820 and 390 px):
  - starters, keyboard and evidence panel or inline evidence;
  - visuals, follow-ups and typos;
  - calendar, unsupported, clinical and SQL declines, and withheld groups;
  - clarification, clear, survival across navigation, reset on refresh, and the deep link;
  - no overflow, no console errors, and no identifiers, timestamps or SQL in the page.
