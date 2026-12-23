# H-Analyze 60-Second Walkthrough

A spoken walkthrough of the live application, about 150 words at a natural pace. It moves from **data engineering → analytics → decision support** and does not try to show every chart.

**Before you start:** open [the live application](https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/) on the Executive Overview in a desktop browser, with [the repository](https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq) ready in a second tab.

| Time | On screen | Say |
|---|---|---|
| **0–10 s** | Executive Overview, top of page; point at the **MIMIC-IV Open Sample · Public Analytics** label | "This is H-Analyze, a healthcare analytics application I built on real, de-identified emergency and lab data from the MIMIC-IV open sample." |
| **10–20 s** | Scroll to the four headline figures and the target-status donut | "The overview gives the headline turnaround times: a median ED stay of about six hours, and lab results in about an hour, each against an illustrative target." |
| **20–30 s** | Laboratory Performance; hover over the STAT and routine bars, then click **STAT** to filter the page | "Here, STAT specimens come back faster than routine ones. Medians and P90s are calculated from detail rows, and clicking a group filters every view on the page." |
| **30–40 s** | Data Quality & Pipeline; the reconciliation card, then the three findings | "Every source row is reconciled, and real data-quality problems, like admission ids that don't match the disposition, are flagged and counted, not quietly cleaned." |
| **40–52 s** | Ask H-Analyze; click the starter **"Which acuity group has the longest ED LOS?"**; point at the evidence panel and the withheld groups | "Ask H-Analyze answers plain-English questions from the same governed metrics. Every number shows its evidence, small groups stay withheld, and no SQL is generated." |
| **52–60 s** | Header **About & technical proof**, Technical proof tab, then the GitHub tab | "Behind it: dbt, DuckDB, a governed metric registry and CI on every change. The code is all on GitHub." |

## If you have longer

- **ED Flow:** click **ESI 2** in the acuity chart to show cross-filtering, and the box plot of spread by acuity.
- **Workflow Bottlenecks:** for admitted patients, 81% of measurable ED time comes before the admission decision.
- **Ask H-Analyze follow-up:** after the lab starter, ask *"What about P90?"* to show that context carries forward. Then ask *"Why can't I analyze weekdays?"* to show a governed decline.

## Points to make if asked

- **Is this a clinical tool?** No. It is operational analytics on a public 100-patient sample: no diagnosis, no treatment advice, no patient-level data.
- **Does Ask use an LLM?** No. It maps questions to registered intents with a deterministic parser and answers only from published, disclosure-controlled results.
- **Is it reproducible?** Yes. One command downloads the open data, verifies the checksums and rebuilds everything, and CI does this on every push.
