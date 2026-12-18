# ADR-008: Public disclosure control: complementary suppression with an exact audit (Phase 5)

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-17 |
| Amends | ADR-004 (public outputs) and ADR-007 decision 7; replaces "complementary suppression is not applied" in [data-policy.md](../data-policy.md) |

## Context

Phase 4 withheld public patient-derived cells counting 1–10 records ("primary suppression") and recorded a known gap: a withheld cell could be recovered as *total minus the shown groups*. In Phase 4 no public dashboard existed. Phase 5 publishes one, and its interactivity makes the gap wider. One fact is published in many views: a KPI, a breakdown, a donut, a histogram, filtered slices of each. Any linear combination of those numbers could reveal a withheld count. Examples: the ED total minus the shown acuity groups; a filtered KPI minus a filtered breakdown; one view of the same stays minus another.

The demo rows are themselves openly published, but the dashboard must behave as it would for data that are not. The same code will run on credentialed data locally, and public behaviour should not depend on that.

## Options considered

1. **Show the totals as "≥ x" or round everything.** Rounding does not stop differencing across many views, and it changes the numbers developers verify against the model.
2. **Drop totals and KPIs from views that have a withheld group.** This is fragile: the same total is published elsewhere (KPI, donut, slice), and a page-local rule cannot see that.
3. **Complementary suppression with an exact audit over everything published together (chosen).** Withhold further cells until no withheld count is derivable from any combination of published counts, and prove it with exact linear algebra.

## Decision

1. **Primary suppression (unchanged rule).** For `audience: public`, a patient-derived cell is withheld if its count n is 1–10, or if it is a rate whose numerator is 1–10. Zero is shown.
2. **One withheld form.** Every withheld cell, primary or complementary, is exactly `{"value": null, "n": null, "status": "suppressed", "display": "Suppressed"}`. It carries no number, bound or numerator field. No evidence object is produced for it.
3. **Statements, not cells.** Every published count is mapped by SQL to the set of workflow entities it counts (n, and k for rates). The entity key is declared per source in `metrics.yml`: stay, specimen, result row or workflow. Two cells over the same entity set are one statement, so a filtered KPI and a breakdown row of the same stays are recognised as one fact.
4. **Line rule.** Within every result line (a 1-D breakdown, or a row or column of a 2-D one), never exactly one count is withheld. A second cell is withheld, the cheapest by cost.
5. **Exact audit.** For each entity universe (ED stays, lab specimens, lab results), the shown statements form a 0/1 incidence matrix over *atoms* (entities with the same membership signature). The protected targets are:
   - every withheld statement of 1–10 entities;
   - every withheld line sum of 1–10.

   A target is leaked iff it lies in the row space of the shown statements. This is tested by Gaussian elimination modulo the prime 2³¹−1, and `tests/test_disclosure.py` cross-checks it against exact rational elimination. A leak is remedied by withholding one more shown statement: a line candidate, or the cheapest statement used by a least-squares combination that produces the target. The audit repeats until it is clean. If it cannot converge, the publish fails with `disclosure_audit_failed`; nothing is half-written.
6. **Scope of the audit = everything published together.** That is one public query, one product, or for the dashboard snapshot all pages *and* all filter slices at once.
7. **Cost order.** The protector withholds the least valuable cell first: slices (1) before 2-D views (10) before 1-D views (100) before KPIs (1000). Within a level, smaller values come first.
8. **Accounting exception.** Whole-definition exclusion accounting is shown exactly and marked `"disclosure": "accounting"`:
   - the metrics are `tat_population_volume`, `tat_eligible_volume`, `tat_excluded_volume`, `tat_exclusion_rate` and `funnel_row_count`;
   - they have no filter, and are grouped only by `exclusion_reason` or `funnel_step`.

   It describes what the pipeline did with every record of a definition, not a patient group. Any filter or patient-attribute grouping removes the exception. A withheld target that is implied by accounting counts alone is public by design. The audit counts it (`implied_by_accounting`) and does not try to hide it.
9. **Public quality context is whole-definition only.** A filtered public result carries the definition's whole accounting, not a filtered (possibly small) exclusion breakdown, and no per-row quality flags.
10. **Ranking.** In a public result ordered by a metric, rows without a value follow the ranked rows in category order. `limit` applies afterwards, so a withheld row never occupies or reveals a rank.
11. **Ops metrics that cannot be entity-audited are not public.** `dq_flagged_rows`, `dq_base_rows` and `dq_flagged_rate` aggregate rows of an ops mart with no entity key. The Phase 3 findings are published through governed fact metrics instead: `ed_hadm_disposition_mismatch_rate` and `ed_pyxis_outside_window_rate`.
12. **Composition is part of the defence.** The dashboard's product definitions are chosen so that the audit withholds little beyond primary suppression:
    - ED breakdowns are not re-sliced by filter (222 stays);
    - ED histogram bands are coarse;
    - the ED page has no 2-D patient-attribute views.

    Each choice is recorded in `products.yml`.
13. **Independent scan.** `safety.py` re-reads the snapshot and the built site, and fails the build on any finding:
    - identifier, timestamp or clinical-value fields;
    - calendar date text;
    - numbers equal to warehouse entity ids;
    - shown small patient-derived counts or rate numerators;
    - a withheld cell with a number or a different label;
    - an accounting marker outside whole-definition accounting;
    - one withheld cell beside a shown total.

    The scan runs inside the export, and again in CI over `web/dist`.
14. **Internal results are untouched.** Developer queries show every value with its n and an "unstable" flag. Calculations are the same for both audiences; only public presentation differs.

## Consequences

- The dashboard's withheld and audit counts are generated in the manifest (`disclosure.audit`) and shown in the technical-proof panel. They are never written by hand.
- `tests/test_disclosure.py` proves for the demo snapshot that, for every complete 1-D public breakdown, *(true total from the internal engine) − (shown groups)* is 0 or ≥ 11. That holds whether or not the total is published. The test also checks the one withheld form, the ranking rule and that the scanner catches each kind of planted leak.
- The joint audit makes the export take a few minutes on the demo. That is acceptable in CI and Pages builds.
- **Scope limitation, stated publicly:** attributes of the entities inside a *published small accounting count* are not protected. Example: whole-definition accounting shows that one ED stay has a negative arrival-to-admission interval. Other published breakdowns may in principle narrow down which acuity or arrival mode that one stay had. This is accepted because the accounting is published deliberately: it is how the dashboard is honest about exclusions. The demo rows are also openly published by PhysioNet. A credentialed publication would need this revisited, for example by suppressing small accounting reasons.
- Rates are protected through their counts (n and numerator k). A rate's value is not otherwise audited; with n and k both ≥ 11 or withheld, it reveals nothing beyond them.
- The threshold of 11 is H-Analyze project policy, not a data-use-agreement clause, as before.
