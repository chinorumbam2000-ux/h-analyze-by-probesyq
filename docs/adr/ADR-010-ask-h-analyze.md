# ADR-010: Ask H-Analyze: a deterministic semantic question layer over the published governed results (Phase 6)

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-22 |
| Amends | Master Blueprint §11 (AI Analytics, including its LLM provider note) for the public demo; builds on ADR-004 (AI data policy), ADR-007 (evidence objects), ADR-008 (disclosure control) and ADR-009 (static delivery) |

## Context

Phase 6 adds natural-language questions to the public, no-login GitHub Pages demo. The answers must:

- use only registered metrics, approved dimensions and disclosure-controlled results;
- state no number that is not an approved evidence object;
- never write SQL, read rows, reveal or infer a withheld value, or give clinical advice;
- keep working on free static hosting, without exposing a secret.

The blueprint anticipated an LLM-based analyst. The question for this phase is whether the MVP needs one.

## Decisions

1. **No LLM in the MVP.** A deterministic parser with a registry-driven intent layer covers the supported question classes:
   - metric lookup, comparison, ranking and target performance;
   - distribution and workflow bottleneck;
   - data quality, coverage and methodology.

   It handles synonyms, modest typos and short follow-ups. An external model would add a secret, a server, cost and a new failure mode, and would bring no new numbers. Every number must come from the governed results either way.
2. **No text-to-SQL.** Questions map to registered intents. Each analytical intent is bound to **one published dashboard visual**, its permitted metrics, TAT definitions, grouping dimension and page filters, all validated against the metric registry by `h-analyze ask validate` (also run by `metrics validate`). No other query path exists.
3. **One public analytical surface.** The static export takes Ask H-Analyze evidence from the same results it protects for the dashboard, after complementary suppression (ADR-008):
   - It writes `ask/evidence/<product>/<visual>.json`: evidence objects from `analytics/evidence.py`, for the base result and the page-filter slices an intent uses.
   - It writes `ask/registry.json`, the validated intent registry.

   No unsuppressed aggregate is published for Ask H-Analyze, and nothing is recomputed in the browser.
4. **Evidence or nothing.**
   - A withheld or empty cell yields no evidence object. It is listed by label and public status only (`unavailable_cells`), so the answer can say "withheld" without a number or a rank.
   - The public-safety scan cross-checks every evidence object against a shown published cell: same query id, grouping, metric, value and n.
   - Knowledge answers may contain numbers only through placeholders resolved from evidence or public metadata. A test rejects hard-coded digits.
5. **Browser-side, session-only.** The parser and answer composer run in the browser (`web/src/ask/`). They load only `ask/registry.json` and the evidence files an answer needs. The small answer visuals (bars, a stage split, a share meter) are drawn from those evidence objects' published values; the full governed chart is one click away ("View this in …" opens the dashboard page with the filter applied and the visual highlighted). The page is a separate, lazily loaded bundle, so dashboard visitors download none of it. Conversation context (last intent, statistic, definition, dimension, filters, groups) lives in memory. A refresh or "Clear conversation" drops it, and nothing is stored or sent anywhere.
6. **Declines are part of the product.** The following get explicit, concise answers, each with supported alternatives where they exist:
   - calendar questions (shifted dates, ADR-002);
   - clinical advice, patient-level or row-level requests, and SQL requests;
   - attempts to reveal a withheld value;
   - topics with no governed metric, and out-of-scope questions.

   Ambiguous questions get a clarification listing the matching intents. Causal questions get the observed pattern plus a causality guardrail.

## Consequences

- Answers are reproducible: the same question and snapshot give the same answer, and a golden question set pins intent and evidence for 91 questions (79 single questions and 6 follow-up conversations of 12 turns) across ED, lab, bottlenecks, targets, data quality, methodology, unsupported, ambiguous, typo, synonym, causal, withheld and follow-up questions.
- Flexibility is bounded by the lexicon and the intents. Questions outside them get a clear "not supported" or a clarification rather than a guess.
- Adding a question class means adding an intent bound to a governed visual, not prompt engineering.

## Future option (not built)

A constrained LLM may later be added for paraphrase coverage or narrative wording, only if both of the following hold:

- it runs behind a server that holds the key (never in the frontend);
- it receives only the parsed question and public evidence objects, and returns an intent key and wording that are validated against this registry.

Credentialed MIMIC rows never reach any model (ADR-004). Text-to-SQL may be evaluated only in a sandboxed developer mode, never in public recruiter mode.
