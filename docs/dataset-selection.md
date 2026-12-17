# H-Analyze by ProbeSyQ — Phase 1: Dataset Selection

| | |
|---|---|
| Document | Dataset Selection, v1.1 |
| Phase | 1 (Blueprint + dataset selection). Corrected in Phase 2; see the revision note below. |
| Date | 2026-12-17 (all sources retrieved on this date) |
| Governing criteria | Master Blueprint §14.1 checklist (used as **pass/fail gates**), plus the weighted matrix below (used to **rank**) |
| Decision | **Option B**: the open MIMIC demos for the public build and demo, plus full credentialed MIMIC-IV-ED + MIMIC-IV for the large-scale analysis. See §7. |

> **Evidence standard.** Every fact below is tagged with how it was established:
> - **[DOC]**: read on the publisher's official page or documentation (sources in §16)
> - **[DATA]**: measured by profiling the open demo files. Downloaded from PhysioNet, SHA-256 checked against the published `SHA256SUMS.txt`, all 13 files OK.
> - **[INFERRED]**: reasoned from DOC and DATA, with the reasoning stated
> - **[UNVERIFIED]**: plausible but not confirmed. Not relied on for any decision.

> **Repository note.** Moved into the repository as `docs/dataset-selection.md` in Phase 2. The original v1.0 text is preserved in git history (first commit). The decisions in §14 are recorded as ADRs in [`docs/adr/`](adr/). Splitting the per-dataset records into `docs/datasets/<name>.md` is deferred.

> **Revision note: v1.1, 2026-12-17 (Phase 2).** Corrections made after checking the sources again:
> 1. **DUA clause 9 (code).** Clause 9 does exist and reads: "If I openly disseminate my results, I will also contribute the code used to produce those results to a repository that is open to the research community." It binds a credentialed user who openly disseminates results from *restricted* data. It does not apply to the open demos. v1.0 overstated it as the reason all H-Analyze code is public. Public code is a **project decision** (ADR-004); clause 9 is an *additional* obligation once full-data results are published.
> 2. **LLM guidance.** PhysioNet published newer guidance on 2025-09-24 ("Use of MIMIC Data with Large Language Models and Online Services"). It requires zero data retention by third-party LLM services, strongly recommends locally deployed LLMs, and names no approved services. It replaces the 2023 post that v1.0 cited.
> 3. **Lab TAT by priority (§4.1, Appendix).** The v1.0 figures STAT 59 / 118 and ROUTINE 73 / 151 min came from specimens collected during a hospital transfer interval (9,486 specimens), not from all non-blood-gas specimens as labelled. Rebuilt by the Phase 2 pipeline, over all 9,202 eligible specimens: STAT 59 / 119, ROUTINE 79 / 293. The pipeline reproduces the v1.0 numbers exactly for the transfer-interval subset. Routine specimens collected outside any transfer interval (n = 887) have a median of 226 min.
> 4. **ODbL attribution wording.** Checked against the full ODbL 1.0 text (§4.3); see §9.
> 5. **Small-cell threshold.** The n < 11 rule is an H-Analyze project policy. Neither the DUA nor any other source read requires it.

---

## 1. Evaluation framework

### 1.1 Gates: Blueprint §14.1 checklist (authoritative, unchanged)

G1 real healthcare data · G2 provenance documented · G3 license allows public portfolio use including derived results · G4 redistribution rights checked · G5 no PHI / no re-identification risk · G6 event-level timestamps (≥3 events per instance) · G7 volume (~10k+ instances, ≥6 months) · G8 ≥2 useful dimensions · G9 timestamp semantics documented · G10 a real operational question · G11 reproducible access · G12 acceptable data quality.

A strategy is **eligible** only if every gate passes for the part of the strategy that relies on it. For example, a public demo may rely on one dataset for G3/G11 and a credentialed dataset for G7.

### 1.2 Weighted matrix (used to rank eligible options)

The blueprint defines no weights, so the suggested weights are used **unchanged**: Real operational data 15 · Timestamp/TAT richness 15 · Analytics-engineering complexity 15 · Dimensional modeling 10 · Data-quality testing 10 · Public portfolio usability 10 · Documentation/provenance 10 · Licensing clarity 5 · Healthcare relevance 5 · Scalability 5 = **100**.

Each criterion is scored 1–5. Points = weight × score / 5.

**Secondary criterion added (gate, not weighted): calendar validity.** Can the timestamps support calendar trends (week, month, day of week)? This is added because the blueprint's "trend" and "change vs previous period" requirements (§7, §9) depend on it, and MIMIC's de-identification breaks it (§5.3). It changes the blueprint's dashboard design, so it is recorded explicitly instead of being hidden inside a score.

---

## 2. Candidates evaluated

| # | Candidate | Category (task §3 preference) |
|---|---|---|
| A | MIMIC-IV-ED Demo v2.2 | Real, open (pref. 1) |
| B | MIMIC-IV-ED v2.2 (full) | Real, credentialed (pref. 2) |
| C | MIMIC-IV Clinical Database Demo v2.2 | Real, open (pref. 1) |
| D1 | MC-MED v1.0.1 (Stanford ED) | Real, credentialed (pref. 2) |
| D2 | NHAMCS Emergency Department public-use file (CDC/NCHS), 2022 | Real, public visit-level survey (pref. 1, survey sample) |
| D3 | CMS Provider Data: Timely & Effective Care (OP-18b etc.) | Real, public, aggregated (pref. 3) |
| D4 | NHS England A&E Attendances & Emergency Admissions | Real, public, aggregated (pref. 3) |
| D5 | Sepsis Cases – Event Log (4TU.ResearchData) | Real, open event log (pref. 1) |
| E1 | HDR UK Gateway: NHS lab turnaround times, 2010–2020 | Real, trusted research environment (TRE) only |
| E2 | Search for open event-level lab-workflow datasets | none found |
| K1 | Kaggle "Emergency Service – Triage" (KTAS, Moon et al. 2019) | Kaggle re-upload of real data |

---

## 3. Verification records

### A. MIMIC-IV-ED Demo — v2.2

| Field | Value |
|---|---|
| Publisher / owner | MIT Laboratory for Computational Physiology, via PhysioNet. Authors Johnson, Bulgarelli, Pollard, Celi, Horng, Mark. [DOC] |
| URL / DOI | https://physionet.org/content/mimic-iv-ed-demo/2.2/ · doi:10.13026/jzz5-vs76 [DOC] |
| Version / date | 2.2, published 2023-02-08. The only version. [DOC] |
| Real or synthetic | Real, de-identified to the MIMIC-IV-ED standard (HIPAA Safe Harbor) [DOC] |
| Setting | Beth Israel Deaconess Medical Center (BIDMC) Emergency Department, Boston [DOC] |
| Size | 100 patients described [DOC]. **Measured: 222 ED stays for 64 subjects.** 36 of the 100 demo patients have no ED stay. [DATA] |
| Tables | `edstays`, `triage`, `vitalsign`, `pyxis`, `diagnosis`, `medrecon` (CSV.gz). 111.8 KB uncompressed. [DOC][DATA] |
| Timestamps | `edstays.intime/outtime`, `vitalsign.charttime`, `pyxis.charttime`, `medrecon.charttime`. **`triage` has no time column.** The docs say the closest approximation of triage time is `intime`. [DOC][DATA] |
| Identifiers | `subject_id`, `stay_id`, `hadm_id` (nullable; set if admitted) [DOC] |
| Lab data | None in this module. They come from the MIMIC-IV hosp module (candidate C). [DOC] |
| ED / flow data | Yes [DOC] |
| Access | Open. "Anyone can access the files, as long as they conform to the terms of the specified license." [DOC] |
| License | Open Data Commons Open Database License v1.0 (ODbL) [DOC] |
| Redistribution | Allowed under ODbL: attribution, share-alike for publicly used adapted databases, keep license notices. [DOC] |
| Citation | MIMIC-IV-ED Demo v2.2 (doi above), plus parent MIMIC-IV-ED v2.2 (doi:10.13026/5ntk-km72), plus the PhysioNet standard citation (Pollard et al., 2026, *Nature Health*, doi:10.1038/s44360-026-00096-z) [DOC] |
| Public-demo suitability | **High** for openness. **Too small for credible statistics** (222 stays). |

### B. MIMIC-IV-ED — v2.2 (full, credentialed)

| Field | Value |
|---|---|
| Publisher | MIT LCP / PhysioNet [DOC] |
| URL / DOI | https://physionet.org/content/mimic-iv-ed/2.2/ · doi:10.13026/5ntk-km72 [DOC] |
| Version / date | 2.2, 2023-01-05. Latest listed version. v2.2 removed 22,625 stays that are held back as a test set. [DOC] |
| Real / setting | Real, de-identified. BIDMC ED, 2011–2019. [DOC] |
| Size | "~425,000 ED stays" [DOC] |
| Tables / timestamps / IDs | Same six tables and columns as the demo. Linkable to MIMIC-IV via `subject_id`, `hadm_id`, `stay_id`. [DOC] |
| Lab data | Via MIMIC-IV hosp `labevents`, linked by subject and time [DOC][INFERRED] |
| Access | Credentialed PhysioNet user, plus CITI "Data or Specimens Only Research" training, plus signing the **PhysioNet Credentialed Health Data Use Agreement 1.5.0** for the project [DOC] |
| License | PhysioNet Credentialed Health Data License 1.5.0 [DOC] |
| Redistribution | **Prohibited.** DUA clause 3: "I will not share access to PhysioNet restricted data with anyone else." [DOC] |
| Publishing results | Allowed. Clause 2: take care to avoid disclosing identity in any publication. Clause 9: "If I openly disseminate my results, I will also contribute the code used to produce those results to a repository that is open to the research community." It applies to results from restricted data that the credentialed user openly disseminates. **No explicit clause on aggregates or small cells.** [DOC] |
| LLM use | **Current guidance (2025-09-24):** "MIMIC data must not be stored or retained by third-party LLM services". Locally deployed LLMs are "strongly recommended". Cloud services must be verified for zero retention, no training use and no human review, and "If a service's data handling practices are unclear or cannot be fully verified, do not use the service." No services are endorsed. It replaces the 2023 post. [DOC] |
| Public-demo suitability | **None for raw or row-level data.** Aggregate findings can be published, together with the code. |

### C. MIMIC-IV Clinical Database Demo — v2.2

| Field | Value |
|---|---|
| Publisher | MIT LCP / PhysioNet [DOC] |
| URL / DOI | https://physionet.org/content/mimic-iv-demo/2.2/ · doi:10.13026/dp1f-ex47 [DOC] |
| Version / date | 2.2, 2023-01-31. Its parent-project link points to MIMIC-IV v1.0, but the page states "The demo shares an identical schema and structure to the equivalent version of MIMIC-IV." [DOC] |
| Real / setting | Real, de-identified (HIPAA Safe Harbor). BIDMC hospital, ICU and ED patients. [DOC] |
| Size | 100 patients [DOC]. **Measured: 275 admissions, 107,727 lab result rows, 11,122 specimens, 498 lab items, 45,154 provider orders (POE).** 15.5 MB uncompressed. [DATA] |
| Tables | hosp: `patients, admissions, transfers, labevents, d_labitems, microbiologyevents, poe, poe_detail, emar, emar_detail, prescriptions, pharmacy, diagnoses_icd, procedures_icd, drgcodes, hcpcsevents, services, omr, provider, d_*`. Also an icu module. [DOC] |
| Lab timestamps | `labevents.charttime`: "usually the time at which the specimen was acquired". `labevents.storetime`: "the time at which the measurement was made available in the laboratory system". [DOC] |
| Other timestamps | `admissions.admittime/dischtime/edregtime/edouttime`, `transfers.intime/outtime`, `poe.ordertime` [DOC] |
| Identifiers | `subject_id`, `hadm_id`, `specimen_id`, `labevent_id`, `itemid`, `transfer_id`, `poe_id` [DOC] |
| Lab metadata | `d_labitems`: `label`, `fluid`, `category` (LOINC column removed). `labevents`: `priority` (ROUTINE/STAT), `flag` (abnormal), `ref_range_lower/upper`, `valueuom`. [DOC][DATA] |
| Demo linkage | Same 100 `subject_id` as the MIMIC-IV-ED demo [DOC]. **Measured: all 64 ED-demo subjects have lab data.** [DATA] |
| Access / license | Open. ODbL v1.0. [DOC] |
| Citation | MIMIC-IV Clinical Database Demo v2.2 (doi above), plus the PhysioNet standard citation [DOC] |
| Public-demo suitability | **High** |

**Full MIMIC-IV (companion to B):** v3.1, published 2024-10-11. 364,627 patients, 546,028 hospitalizations, data from 2008–2022. Credentialed, under the same license and DUA as B. v3.1 restored `labevents`/`d_labitems` itemid consistency with v2.2. ED data are a separate project (MIMIC-IV-ED). [DOC]

### D1. MC-MED — v1.0.1

| Field | Value |
|---|---|
| Publisher | Kansal, Chen, Jin, Rajpurkar, Kim. Stanford Health Care ED, via PhysioNet. [DOC] |
| URL / DOI | https://physionet.org/content/mc-med/ · doi:10.13026/wvyw-g663 · paper: *Sci Data* 12, 1094 (2025) [DOC] |
| Version / date | 1.0.1, 2025-09-25 [DOC] |
| Real / size | Real, de-identified. 118,385 adult ED visits, 70,545 patients, Sept 2020 – Sept 2022. [DOC] |
| Tables | `visits, orders, labs, rads, meds, pmh, numerics, waveform_summary`, plus waveform records [DOC] |
| Timestamps | visits: `Arrival_time, Roomed_time, Dispo_time, Admit_time` (admit order), `Departure_time`. labs: `Order_time, Result_time`. rads: `Order_time, Result_time`. orders: `Order_time, First_admin_time, Result_time`. **No triage time and no specimen collection time.** [DOC] |
| Date shift | Per patient, anchored to 2150–2350, **preserving season (quarter)** [DOC] |
| Access / license | Credentialed. PhysioNet Credentialed Health Data License 1.5.0 + DUA 1.5.0. **No open demo.** [DOC] |
| Public-demo suitability | **None** (same restrictions as B) |

### D2. NHAMCS Emergency Department public-use file (2022)

| Field | Value |
|---|---|
| Publisher | CDC National Center for Health Statistics (NCHS) [DOC] |
| URL | https://www.cdc.gov/nchs/nhamcs/documentation · 2022 ED documentation PDF (§16) [DOC] |
| Real / design | Real national probability sample of ED visits with weights (`PATWT`). Disclosure-masked. [DOC] |
| Size | **16,025 sample visits in 2022.** One flat file per year. "2022 was the final year for NHAMCS." [DOC] |
| Time fields | `ARRTIME` (arrival, military time). `WAITTIME`: arrival to first provider contact, in minutes. `LOV`: length of visit, in minutes. `BOARDED`: "from date/time of hospital admit order to date/time patient actually left the ED", in minutes. `VDAYR` (day of week). `VMONTH` (use with caution; NCHS advises no seasonal estimates). [DOC] |
| Dimensions | `IMMEDR` (triage level), dispositions (`ADMITHOS`, `LWBS`, `DIEDED`…), diagnostic test flags (e.g. `CBC`, `BMP`) **without times** [DOC] |
| Access / license | Public-use download. NCHS public-use data restrictions apply: no re-identification, no linkage. Exact terms text **[UNVERIFIED]**. |
| Public-demo suitability | **High** for openness. No lab workflow. No relational structure. |

### D3. CMS Timely & Effective Care (Provider Data)

Facility-level **aggregates**, e.g. OP-18b "median time from ED arrival to ED departure for discharged ED patients". CMS is replacing OP-18/OP-22 with the new ECAT eCQM, and the transition timing is unclear. [DOC, secondary sources] No event-level data. License text not checked [UNVERIFIED]. Useful only as an external **benchmark**.

### D4. NHS England A&E Attendances & Emergency Admissions

Monthly **provider-level counts**, including 4-hour performance and waits of more than 12 hours from decision to admit. Accredited official statistics, with monthly files since 2015-16. [DOC] Reuse licence wording not confirmed [UNVERIFIED]. Counts, not durations. Benchmark use only.

### D5. Sepsis Cases – Event Log

| Field | Value |
|---|---|
| Publisher | F. Mannhardt, Eindhoven University of Technology. 4TU.ResearchData. doi:10.4121/uuid:915d2bfb-7e84-49ad-a286-dc35f063a460. v1, 2016-12-07. [DOC] |
| Real / size | Real hospital ERP event log. "about 1000 cases … 15,000 events … 16 different activities", 39 attributes. Single XES file (202 KB). [DOC] |
| Timestamps | "The time stamps of events have been randomized, but the time between events within a trace has not been altered." [DOC] Activity names (ER registration, triage, lab tests, antibiotics, admission, release) are reported in the literature but **[UNVERIFIED]** here: the readme download returned HTTP 403. |
| License | 4TU General Terms of Use: attribution required, distribution allowed with acknowledgement, and "remix, transform or build upon the data, but only for **non-commercial** purposes". The publisher must be told about publications. [DOC] |
| Public-demo suitability | Medium. Small volume, one file, non-commercial terms. |

### E1 / E2. Laboratory-workflow datasets

- **E1, HDR UK:** NHS laboratory turnaround times for electronic blood test orders, 2010–2020. Access is **TRE/SDE only** (secure environments) [DOC]. Excluded at gate G3/G11.
- **E2:** a targeted search found **no openly licensed, event-level laboratory dataset** with separate collection, receipt, analysis and verification timestamps. Published lab-TAT studies (e.g. collect→receive→result designs) do not release their data. **Conclusion: a full LIS audit-trail dataset is not publicly available.** H-Analyze will not claim one.

### K1. Kaggle "Emergency Service – Triage Application" (KTAS)

The underlying study (Moon et al., *PLOS ONE* 2019, doi:10.1371/journal.pone.0216972) used 1,267 adult records from two Korean EDs, collected to study triage accuracy [DOC]. The Kaggle upload's license, field list and timing semantics are **[UNVERIFIED]**. It is small, a single table, and built for triage studies, not operations. **Rejected** under the task's Kaggle rule: the provenance of the upload is not verified, and it is too small.

---

## 4. Turnaround-time feasibility

Legend: **D** = directly derivable within one source table/module · **L** = requires linkage across tables or modules · **P** = proxy (the label must say so) · **✗** = not available

### 4.1 MIMIC (A + B for ED, C + full MIMIC-IV for hospital/lab)

**ED intervals**

| Interval | Status | Fields | Evidence |
|---|---|---|---|
| Arrival → ED departure (ED length of stay) | **D** | `edstays.intime → outtime` | [DATA] 222/222 complete, 0 negative. Demo median 351 min, P90 943 min. |
| Arrival → triage | **✗** | `triage` has no time | [DOC] |
| Triage → provider / arrival → provider | **✗** | No provider-seen time in MIMIC-IV-ED | [DOC] |
| Arrival → disposition decision | **✗** | No decision time | [DOC] |
| Arrival → hospital admission time | **L, P** | `edstays.hadm_id → admissions.admittime` | [DATA] 172/172 linked. Median 264 min. `admittime` is documented only as "admitted to the hospital", not as the admit order or decision. |
| Hospital admission time → ED departure ("post-admission ED dwell", boarding proxy) | **L, P** | `admissions.admittime → edstays.outtime` | [DATA] median 85 min, P90 225. 1 negative case (flagged). |
| Arrival → first medication dispensed | **D** | `pyxis.charttime` (min) | [DOC] "closest approximation to the time the medication was administered". [DATA] 176 stays, median 116 min. |
| Arrival → first lab specimen collected | **L** | `labevents.charttime` within `[intime, outtime]` for the same `subject_id` | [DATA] 203/222 stays. Median 50 min. **83.6 % of ED-window labs have NULL `hadm_id`**, so the join must use the time window, not `hadm_id`. 0 specimens matched more than one stay. |
| Arrival → first charted vital sign | D (low value) | `vitalsign.charttime` | [DATA] median 2 min. 6.6 % of vitals fall outside the stay window. Not promoted as a metric. |
| Calendar trends (week/month/day of week) | **✗** | Per-patient date shift | §5.3 |
| Hour of day / shift patterns | **D** | Local clock time | [INFERRED] §5.3 |

**Laboratory intervals**

| Interval | Status | Fields | Evidence |
|---|---|---|---|
| Order → collection | **✗ (not reliable)** | `poe.ordertime` has no documented key to `labevents` | [DOC] no shared id. [DATA] `order_provider_id` is NULL on 84.4 % of lab rows. Only 331 of 11,122 specimens have a single candidate order. |
| Collection → receipt / accession | **✗** | Not recorded | [DOC] |
| Receipt → result (analytic) | **✗** | Not recorded | [DOC] |
| Result → verification | **✗** | Not recorded. `storetime` is "made available", not an audit of verification. | [DOC] |
| Verification → interface transmission → EHR availability | **✗** | Not recorded | [DOC] |
| **Collection → result available** (per test) | **D** | `charttime → storetime` | [DATA] 106,735 rows. Median 65 min, P90 177. 0 negative. 237 zero-minute. 0.9 % NULL `storetime`. |
| **Collection → first result** (per specimen) | **D** | min(`storetime`) per `specimen_id` | [DATA] each specimen has exactly one `charttime` (0 exceptions). All 9,202 eligible specimens: STAT median 59 / P90 119, ROUTINE 79 / 293. *(v1.0 printed 59 / 118 and 73 / 151, which apply only to specimens collected during a transfer interval; see the revision note.)* 651 specimens have no `storetime` on any result. |
| **Collection → last result** (specimen complete) | **D** | max(`storetime`) per specimen | [DATA] median 67, P90 276 |
| Lab TAT by collecting care unit | **L** | specimen `charttime` within `transfers.[intime, outtime)`, excluding `discharge` rows | [DATA] 9,486/11,122 specimens (85.3 %) attributed to exactly 1 unit, 0 ambiguous. ED median 45 min vs Medicine 84 min. |

**Blood gas:** all 9,329 blood-gas rows have NULL `priority`, and the median collection→result is 2 min [DATA]. Their timing behaves like point-of-care testing, so blood gas is **excluded from lab TAT metrics** and reported separately (exclusion reason `point_of_care_like`).

**What this means:** MIMIC provides an **ED length-of-stay + admission-dwell + lab result-availability** model. It does **not** provide a LIS audit log. The only lab stage it supports is *collection (charted) → result available*. Receipt, analysis, verification and interface stages are **not available**, and H-Analyze will say so in the UI and docs.

### 4.2 Other candidates (summary)

| Candidate | ED intervals | Lab intervals |
|---|---|---|
| D1 MC-MED | **D**: arrival→rooming, rooming→disposition, disposition→admit order, admit order→departure, arrival→departure | **D**: order→result (no collection time); radiology order→result |
| D2 NHAMCS | **D** (durations): arrival→provider, arrival→departure, admit order→departure. Provider→admit order is derivable as the remainder. | ✗ (test flags only) |
| D3 / D4 | Aggregates only (median LOS, % within 4 h) | ✗ |
| D5 Sepsis log | Registration→triage→lab→antibiotics→admission/release, if the activity labels are confirmed | Lab event times only (meaning collection vs result unverified) |
| K1 | [UNVERIFIED] | ✗ |

---

## 5. Special MIMIC evaluation (task §10–§12)

### 5.1 Is the same dbt model reusable from demo to full?

- **Yes, by design.** The demo "shares an identical schema and structure to the equivalent version of MIMIC-IV" [DOC]. The ED demo is the same six-table structure [DOC][DATA].
- **Version caveat:** the demos correspond to MIMIC-IV **v2.2** and MIMIC-IV-ED **v2.2**. The full hosp module is now **v3.1**, which adds 2020–2022 data and verified itemid consistency with v2.2. Column-level differences between the v2.2 demo and v3.1 are **[UNVERIFIED]** until credentialed access. *Mitigation:* staging models are the only version-aware layer. The source is selected by a dbt `var` (`mimic_source: demo | full`), and any schema differences are handled in staging.
- **Temporal-overlap caveat:** MIMIC-IV-ED covers 2011–2019 and MIMIC-IV v3.1 covers 2008–2022. ED analyses should be restricted to stays present in both.

### 5.2 Does the strategy deliver what the task asks?

| Requirement | Result |
|---|---|
| Open reproducibility for recruiters | ✅ Demos are open (ODbL) and download without credentials. Checksums verified. |
| Real clinical provenance | ✅ BIDMC, IRB-approved, HIPAA Safe Harbor de-identification |
| Path to large-scale analysis | ✅ ~425k ED stays and 546k admissions, *after the user is credentialed* |
| ED + laboratory linkage | ✅ Shared `subject_id`. Time-window attribution verified on the demo (0 ambiguous matches). |
| No invented synthetic event data | ✅ No synthetic generator is needed for the MVP |
| Useful TAT analytics | ✅ but **narrower than the blueprint**: ED LOS, admission-dwell proxy, arrival→first lab, arrival→first med, lab collection→result by priority, category, care unit and hour. ❌ No triage, provider, order, receipt or verification stages. ❌ No calendar trends. |

### 5.3 Time semantics (decisive constraint)

- **Per-patient shift:** "A single date shift was assigned to each subject_id". Intervals within a patient are preserved, but "distinct patients are not temporally comparable" [DOC]. Demo dates span the years 2110–2202 [DATA].
- **Day of week and season are not released.** "Instead of releasing the day of the week and the season, we have released the approximate year of patient admission." [DOC] → **calendar trends, day-of-week, month and "previous period" comparisons are invalid.**
- **Time of day is preserved [INFERRED]:** the shift is "an offset measured in days" [DOC], which leaves clock time unchanged. The demo confirms it empirically: ROUTINE specimen collection peaks at 05:00–06:00 (morning draws), and ED arrivals are lowest at 00:00–07:00 and peak at 11:00–21:00 [DATA]. → **Hour-of-day and shift analyses are valid.** This is stated as an inference in the product.
- **Approximate era:** `patients.anchor_year_group` gives a real 3-year window (full data: 2008–2010 … 2020–2022; demo: 2011–2013 and 2014–2016 only) [DOC][DATA]. Coarse era comparisons are possible on the **full** data only.
- **Timezone:** not stated in the MIMIC-IV docs read here. **ASSUMPTION:** local BIDMC clock time. Daylight-saving effects cannot be detected after the shift and are accepted as a documented limitation.

### 5.4 Verdict

**Strategy approved, with a narrowed scope.** The available tables support real, defensible ED and lab TAT analytics. The blueprint must be amended (ADR) to (1) remove calendar trends and previous-period comparisons for MIMIC, replacing them with **segment comparisons** (acuity, disposition, arrival mode, shift, hour, care unit, priority) and **era comparisons** on full data only, and (2) limit lab stages to collection → result available.

---

## 6. Scoring matrix

Scores 1–5. Points = weight × score / 5.

| Criterion (weight) | A ED demo | B ED full | C IV demo | **A+C demos** | **B + full IV** | **Option B: demos + full** | D1 MC-MED | D2 NHAMCS | D3 CMS | D4 NHS A&E | D5 Sepsis log | K1 Kaggle KTAS |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Real operational data (15) | 5 | 5 | 5 | 5 | 5 | 5 | 5 | 5 | 3 | 3 | 4 | 4 |
| Timestamp / TAT richness (15) | 2 | 2 | 2 | 3 | 3 | 3 | 4 | 3 | 1 | 1 | 3 | 1 |
| AE complexity (15) | 3 | 3 | 4 | 5 | 5 | 5 | 4 | 2 | 2 | 2 | 2 | 1 |
| Dimensional modeling (10) | 3 | 3 | 4 | 5 | 5 | 5 | 4 | 3 | 2 | 2 | 2 | 2 |
| Data-quality testing (10) | 3 | 4 | 5 | 5 | 5 | 5 | 4 | 3 | 2 | 2 | 3 | 2 |
| Public portfolio usability (10) | 5 | 1 | 5 | 5 | 1 | 4 | 1 | 5 | 5 | 5 | 4 | 2 |
| Documentation / provenance (10) | 5 | 5 | 5 | 5 | 5 | 5 | 4 | 5 | 4 | 4 | 3 | 2 |
| Licensing clarity (5) | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | 4 | 3 | 4 | 1 |
| Healthcare relevance (5) | 5 | 5 | 5 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | 4 |
| Scalability (5) | 5 | 5 | 5 | 5 | 5 | 5 | 4 | 3 | 3 | 3 | 1 | 1 |
| **Weighted total (100)** | **77** | **70** | **86** | **94** | **85** | **91** | **78** | **73** | **55** | **54** | **61** | **40** |

**Gate results (§14.1 plus calendar validity)**

| Option | Failing gates | Eligible as MVP strategy? |
|---|---|---|
| A, C, A+C (demos only) | **G7 volume** (222 ED stays; 100 patients). Calendar validity. | Only as a fallback (Option A, §7.3) |
| B + full IV (credentialed only) | **G3/G4/G11 public use**: no redistribution, no credential-free rebuild, no live demo. Calendar validity. | No |
| **Option B: demos + full** | Calendar validity only (handled by ADR, §5.4) | **Yes. Highest-scoring eligible option.** |
| D1 MC-MED | G3/G4/G11 public use (no open demo) | No (Phase 8 second source) |
| D2 NHAMCS | G6 partial (durations, not event timestamps). Survey weights. No lab. Final year 2022. | Eligible ED-only alternative, but lower score |
| D3, D4 | G6, G7 (aggregates) | No (benchmarks only) |
| D5 | G7 volume (~1,000 cases). Non-commercial terms. | No |
| E1 | G3, G11 (TRE only) | No |
| K1 | G2, G3 (upload provenance and license unverified) | No |

The A+C demos score highest on raw points (94) but fail the blueprint's volume gate. Option B gives up one point of public usability to gain statistical credibility and passes every gate.

---

## 7. Recommended MVP dataset strategy

### **Option B: MIMIC demos for the public build and demo, plus full credentialed MIMIC for the large-scale analysis**

| Layer | Data | Where it runs | What is public |
|---|---|---|---|
| Public build, CI and live demo | MIMIC-IV-ED Demo v2.2 + MIMIC-IV Clinical Database Demo v2.2 (ODbL) | GitHub Actions, public host | Code, the derived demo database (under ODbL), live dashboard, AI assistant |
| Large-scale analysis | MIMIC-IV-ED v2.2 + MIMIC-IV v3.1 (credentialed) | **The user's local machine only** | Code, plus **aggregate, small-cell-suppressed results** (static report or figures) |

### 7.1 Why it won
1. It is the **only eligible option that links ED flow to laboratory results** with real timestamps. No synthetic events are needed.
2. **Same dbt project, two sources.** The demo's schema matches the full schema, so recruiters can rebuild everything without credentials, and credentialed reviewers can reproduce the large-scale numbers with the same code. Publishing that code is a project decision. DUA clause 9 also requires it once full-data results are openly disseminated.
3. **Highest analytics-engineering value:** 10+ related tables, nullable keys, time-window joins, event normalization, per-patient time semantics and real data-quality defects to test (all measured, §8).
4. **Honest scope:** its limits (no triage, provider or verification times; no calendar trends) are documented. Working around them visibly is itself portfolio evidence.

### 7.2 Why not the others
- **Option C (NHAMCS):** open and larger, but a flat survey file with weights, no lab workflow, no relational modeling and no unit-level dimension. Kept as a **Phase 8 national ED benchmark** (`BOARDED`, `WAITTIME`, `LOV`).
- **MC-MED:** the richest ED stage timestamps (rooming, disposition, admit order), but credentialed with no open demo, so the public build would have nothing to run on. It is the **best Phase 8 second source** for proving the canonical event model generalizes.
- **Option D (summary + synthetic):** not needed, because real event-level data exist.

### 7.3 Fallback
If credentialing is delayed or denied, ship the MVP on **Option A (demos only)**. Every UI view then shows "100-patient open demo: illustrative, not statistically representative". The architecture is unchanged.

---

## 8. Dataset limitations (all carried into product docs and AI limitations)

1. **No triage, provider-seen, disposition-decision, order (reliable), receipt, analysis or verification timestamps.**
2. `storetime` = result *available in the lab system*. It is not a verified, released or interfaced timestamp. `charttime` = *usually* the specimen collection time.
3. **No calendar trends, day of week or seasonality.** Era (3-year window) only, on the full data.
4. `admittime` meaning for ED patients is undocumented (admission order vs bed assignment), so admission-dwell is a **proxy**.
5. Single centre (BIDMC, Boston). Results do not generalize to other hospitals.
6. ED data cover 2011–2019. Practice changes over that period are only partly visible (era).
7. Demo volume: 222 ED stays, 11,122 specimens. Medians are stable, but P90 by segment is often suppressed (n < 30).
8. Lab orders for ED patients mostly lack `hadm_id` (83.6 %), so ED attribution depends on the time-window rule.
9. 14.7 % of specimens fall outside any transfer interval, so they have no care unit ("Outpatient / unattributed").
10. No staffing, census, bed-capacity or instrument data, so **no causal attribution** of delays.
11. Data quality issues found in the demo: 6.8 % missing triage acuity, 6.6 % of vitals outside the stay window, 19 % disagreement between `admissions.edouttime` and `edstays.outtime`, 1 case with admission time after ED departure, 22 non-ADMITTED stays that carry a `hadm_id`, 237 zero-minute lab TATs.

---

## 9. Public Portfolio Data Policy

**Conservative by default. If in doubt, do not publish.**

| Question | Policy |
|---|---|
| **Source files in GitHub?** | **No MIMIC source files are committed**, not even the ODbL demos. Ingestion downloads the demos from PhysioNet's open URLs and checks SHA-256 against `SHA256SUMS.txt`. (ODbL would allow redistribution, but fetching keeps provenance clean and avoids share-alike obligations on the repo.) |
| **Test fixtures** | dbt unit tests use **small, hand-written synthetic fixtures** labelled as synthetic. They are never copied from MIMIC rows. |
| **Must stay excluded** | Everything from credentialed MIMIC-IV / MIMIC-IV-ED: raw files, staging extracts, DuckDB files, Parquet, row-level query results, case timelines, notebooks with outputs, screenshots showing row-level data, logs containing rows. `.gitignore` covers `data/` and `*.duckdb`, and a pre-commit check blocks data files above a size threshold. |
| **Derived aggregates** | *Demo:* may be published, including the derived demo database behind the live demo. Under ODbL it is offered under ODbL with attribution. *Full:* only **aggregate tables** may be published (static report, figures, README numbers), with **cells of n < 11 suppressed**. That threshold is an **H-Analyze project policy**. The DUA has no small-cell clause, and no authoritative source read requires this number. No row-level data, no case drill-through, no rare-category combinations. |
| **Attribution (required)** | Cite MIMIC-IV-ED Demo v2.2 (doi:10.13026/jzz5-vs76), MIMIC-IV Clinical Database Demo v2.2 (doi:10.13026/dp1f-ex47) and, when full results are shown, MIMIC-IV-ED v2.2 (doi:10.13026/5ntk-km72) and MIMIC-IV v3.1 (doi:10.13026/kpb9-mt58), plus the PhysioNet standard citation. ODbL 1.0 §4.3 requires a notice on publicly used produced works (charts, dashboards). The license's example wording is "Contains information from DATABASE NAME, which is made available here under the Open Database License (ODbL)", with the database name linked to its URI. Place it in the README, the dashboard footer and the data-download page. |
| **Never commit** | Credentialed data in any form. PhysioNet credentials or tokens. LLM API keys. Any attempt to re-identify, or any linkage to outside individual-level data (DUA clause 1). |
| **Credentialed data locally?** | **Yes**, only by the credentialed user personally (DUA clause 3: no sharing). Stored on an encrypted local disk, outside the OneDrive-synced project folder (`data/` is gitignored and must not sit in a cloud-synced path). Never uploaded to CI, the cloud host or a shared drive. |
| **AI assistant + credentialed data** | **Disabled for full data in the MVP.** No credentialed data, including aggregates, goes to any LLM API unless a configuration that meets PhysioNet's 2025 guidance is documented in an ADR. That guidance requires zero data retention and recommends local LLMs. The public AI assistant runs on **demo data only**. |
| **Code publication** | All H-Analyze code is public as a **project decision** (reproducibility and review). In addition, DUA clause 9 requires the code behind any openly disseminated full-data results to be in an open repository. |
| **Live demo reproducibility** | The live demo is built **only from the open demos** by `make` (download → checksum → dbt build). Any visitor can rebuild it without credentials. Full-data results are labelled "computed privately under the PhysioNet DUA; reproducible by credentialed users with tag `vX`". |

---

## 10. Proposed MVP business problem

> **For patients in the BIDMC emergency department, where does ED time accumulate — before hospital admission is recorded, or after it while the patient is still in the ED — and how do lab collection-to-result times for ED patients vary by priority, test category, acuity and time of day?**

This uses only supported fields: ED LOS, the admission-dwell proxy, arrival→first lab, lab collection→result, acuity, disposition, arrival mode, hour and shift, care unit, priority and category. It answers a real operational question (ED crowding and boarding, lab responsiveness) without assuming stages that don't exist.

---

## 11. Initial governed metrics (MIMIC-supported only)

Blueprint §7 rules apply: one TAT definition per query, `quantile_cont`, eligibility flags, small-n suppression.

**TAT definitions (seed `seed_tat_definitions`)**

| Code | Start → end | Population | Status |
|---|---|---|---|
| `ED_ARRIVAL_TO_DEPARTURE` | `intime → outtime` | All ED stays | D |
| `ED_ARRIVAL_TO_ADMISSION` | `intime → admittime` | Admitted stays with linked `hadm_id` | L, P |
| `ED_ADMISSION_TO_DEPARTURE` | `admittime → outtime` | Same | L, P (boarding proxy) |
| `ED_ARRIVAL_TO_FIRST_LAB_COLLECTION` | `intime → min(lab charttime)` | Stays with ≥1 lab in window | L |
| `ED_ARRIVAL_TO_FIRST_MED` | `intime → min(pyxis charttime)` | Stays with ≥1 dispense | D |
| `LAB_COLLECT_TO_FIRST_RESULT` | specimen `charttime → min(storetime)` | Non-blood-gas specimens | D |
| `LAB_COLLECT_TO_LAST_RESULT` | specimen `charttime → max(storetime)` | Same | D |

**Metrics**

| Metric | Notes / limitations |
|---|---|
| `volume`, `eligible_volume` | Per TAT definition |
| `median_tat`, `mean_tat`, `p90_tat` | Medians are the headline. P90 is suppressed when n < 30. |
| `within_target_pct`, `delayed_cases`, `delay_rate` | **Targets are demo targets** (configurable seed, labelled "demo") until a cited source is chosen in Phase 4 |
| `stage_contribution_pct` | Exact for the **admitted ED pathway**: arrival→admission + admission→departure = LOS. For lab: collection→first result + first→last result = collection→last result. |
| `segment_gap` (replaces calendar "change vs previous period") | Metric for a segment vs overall baseline or a reference segment (e.g. STAT vs ROUTINE, night vs day shift, ESI 2 vs ESI 3). Absolute and relative. |
| `era_change` (full data only) | Metric by `anchor_year_group` vs the previous group. Approximate 3-year windows. Never shown on demo data (only 2 groups, small n). |
| `outlier_rate` | Q3 + 3×IQR per TAT definition × priority/acuity |
| `exclusion_rate` | By reason. Shown in the Pipeline view. |

**Removed vs blueprint** (not supported): calendar trend, previous-period change, day-of-week, triage/provider/verification-stage metrics, order-to-collection.

---

## 12. Proposed MVP data model

### 12.1 Sources (`sources.yml`, `var('mimic_source')` selects the demo or full schema)
`mimiciv_ed`: `edstays, triage, vitalsign, pyxis, diagnosis` · `mimiciv_hosp`: `patients, admissions, transfers, labevents, d_labitems`
*Deferred:* `medrecon`, `poe` (linkage not reliable), `microbiologyevents`, icu module.

### 12.2 Staging (1:1, typed, renamed, timestamps parsed; no business logic)
`stg_mimic_ed__edstays`, `stg_mimic_ed__triage`, `stg_mimic_ed__vitalsign`, `stg_mimic_ed__pyxis`, `stg_mimic_ed__diagnosis`, `stg_mimic_hosp__patients`, `stg_mimic_hosp__admissions`, `stg_mimic_hosp__transfers`, `stg_mimic_hosp__labevents`, `stg_mimic_hosp__d_labitems`

### 12.3 Seeds
`seed_tat_definitions`, `seed_workflow_stages`, `seed_tat_targets` (demo-labelled), `seed_shifts`, `seed_plausibility_limits`, `seed_event_type_map` (MIMIC column → canonical event), `seed_lab_category_rules` (blood gas → `point_of_care_like`)

### 12.4 Intermediate

| Model | Grain | Purpose |
|---|---|---|
| `int_ed_stays__enriched` | ED stay | Adds triage acuity, admission link, primary diagnosis (`seq_num = 1`), age band, era |
| `int_lab_specimens` | specimen | Collection time, first/last result, priority, category, fluid, n_tests, POC flag |
| `int_lab_specimens__care_unit` | specimen | Care unit at collection (non-discharge transfer interval). NULL → "unattributed". |
| `int_lab_specimens__ed_attributed` | specimen | `stay_id` if collected within an ED stay window (≤1 match, enforced by a test) |
| `int_workflow_events__unioned` | workflow × canonical event | `ED_ARRIVED, ED_FIRST_LAB_COLLECTED, ED_FIRST_MED_DISPENSED, HOSP_ADMITTED, ED_DEPARTED, LAB_COLLECTED, LAB_FIRST_RESULT_AVAILABLE, LAB_LAST_RESULT_AVAILABLE` |
| `int_workflow_stage_durations` | workflow × stage | Durations plus eligibility and exclusion reasons |
| `int_patient_era` | subject | `anchor_year_group` → approximate era per event year |
| `int_tat_outlier_thresholds` | TAT definition × priority | Q1, Q3, IQR, threshold |

### 12.5 Dimensions

| Dimension | Grain / key | Source |
|---|---|---|
| `dim_time_of_day` | hour 0–23 / `hour_key` | Generated, plus `seed_shifts` |
| `dim_acuity` | ESI level / `acuity_key` (incl. "missing") | `triage.acuity` |
| `dim_lab_priority` | STAT / ROUTINE / POC-like | `labevents.priority` |
| `dim_disposition` | disposition / `disposition_key` | `edstays.disposition` (8 values) |
| `dim_arrival_mode` | arrival transport / `arrival_mode_key` | `edstays.arrival_transport` (replaces `dim_encounter_type`) |
| `dim_care_unit` | care unit / `care_unit_key` (incl. "unattributed") | `transfers.careunit` (stands in for `dim_department`) |
| `dim_lab_test` | itemid / `lab_test_key` | `d_labitems` (label, fluid, category) |
| `dim_era` | anchor_year_group / `era_key` | `patients` (replaces `dim_date`) |
| `dim_tat_definition`, `dim_workflow_stage` | per seed | Seeds |

### 12.6 Facts

| Fact | Grain | PK | FKs | Metric purpose |
|---|---|---|---|---|
| `fct_ed_visits` | one ED stay | `ed_stay_key` (from `stay_id`) | acuity, disposition, arrival_mode, time_of_day (arrival hour), era, `hadm_id` (degenerate) | ED volume, segment profile, drill-through |
| `fct_lab_specimens` | one specimen | `specimen_key` (from `specimen_id`) | lab_priority, care_unit, time_of_day (collection hour), era, `ed_stay_key` (nullable) | Lab volume, specimen TAT |
| `fct_lab_results` | one result row | `lab_result_key` (from `labevent_id`) | specimen_key, lab_test | Per-test result-availability time, abnormal-flag context |
| `fct_workflow_stage_durations` | workflow × stage | (`workflow_key`, `stage_key`) | Workflow dims + `dim_workflow_stage` | Stage contribution |
| `fct_turnaround_times` | workflow × TAT definition | (`workflow_key`, `tat_definition_key`) | All conformed dims for the workflow | **All governed TAT metrics** |

### 12.7 Marts

| Mart | Grain | PK | Purpose |
|---|---|---|---|
| `mart_ed_flow_by_segment` | acuity × disposition × arrival_mode × TAT definition | composite | ED scorecard (volume, median, P90 (non-additive), within-target) |
| `mart_ed_admission_dwell` | acuity × arrival_mode × shift | composite | Before/after-admission decomposition for admitted stays |
| `mart_lab_tat_by_unit_priority` | care_unit × lab_priority × lab category × TAT definition | composite | Lab responsiveness by location and priority |
| `mart_hourly_patterns` | workflow_type × TAT definition × hour | composite | Hour and shift heatmaps |
| `mart_bottlenecks` | workflow_type × segment × stage | composite | Stage contribution ranking |
| `mart_target_compliance` | TAT definition × priority/acuity × care_unit | composite | Compliance against demo targets |
| `mart_tat_by_era` *(full only)* | era × TAT definition × priority/acuity | composite | Era comparisons |
| `mart_pipeline_status` | run × model/test | (`run_id`, `node_id`) | Pipeline & DQ view |

Percentiles in marts are fixed-grain and labelled non-additive. Filtered percentiles are computed at query time from `fct_turnaround_times` (Blueprint §6.4).

---

## 13. Data-quality tests (MIMIC-specific; thresholds come from demo profiling)

### 13.1 dbt schema (generic) tests

| Model | Test |
|---|---|
| `stg_mimic_ed__edstays` | `unique` + `not_null` `stay_id`. `not_null` `intime`, `outtime`, `subject_id`. `accepted_values` disposition (HOME, ADMITTED, TRANSFER, LEFT WITHOUT BEING SEEN, OTHER, LEFT AGAINST MEDICAL ADVICE, ELOPED, EXPIRED). `accepted_values` arrival_transport (WALK IN, AMBULANCE, UNKNOWN, OTHER, HELICOPTER). |
| `stg_mimic_ed__triage` | `unique` `stay_id`. `relationships` → edstays. `accepted_values` acuity 1–5 (nulls allowed, monitored). |
| `stg_mimic_ed__vitalsign`, `__pyxis`, `__diagnosis` | `relationships` `stay_id` → edstays |
| `stg_mimic_hosp__labevents` | `unique` `labevent_id`. `not_null` `specimen_id`, `itemid`, `charttime`. `relationships` `itemid` → d_labitems. `accepted_values` priority (ROUTINE, STAT, null). |
| `stg_mimic_hosp__admissions` | `unique` `hadm_id` |
| `fct_*` | `dbt_utils.unique_combination_of_columns` on every declared grain. `relationships` on every FK. |
| `fct_turnaround_times` | `expression_is_true: tat_minutes >= 0` where eligible |

### 13.2 Custom SQL (singular) tests

| Test | Rule | Severity (demo baseline) |
|---|---|---|
| `assert_ed_intime_before_outtime` | `intime <= outtime` | error (demo: 0) |
| `assert_specimen_single_collection_time` | One `charttime` per `specimen_id` | error (demo: 0) |
| `assert_specimen_single_category_fluid` | One category and one fluid per specimen | error (demo: 0) |
| `assert_lab_store_after_chart` | `storetime >= charttime` | error (demo: 0 negative) |
| `assert_specimen_max_one_ed_stay` | Time-window attribution is unique | error (demo: 0) |
| `assert_specimen_max_one_care_unit` | Care-unit attribution is unique | error (demo: 0) |
| `assert_ed_hadm_links_to_admission` | Every `edstays.hadm_id` exists in admissions | error (demo: 172/172) |
| `assert_admit_before_ed_departure` | `admittime <= outtime` | warn > 1 %, error > 5 % (demo: 1/172) |
| `assert_ed_out_matches_admissions` | `edouttime = outtime` agreement | warn below 75 % (demo: 80.8 %) |
| `assert_vitals_within_stay` | vitals inside `[intime, outtime]` | warn > 10 % (demo: 6.6 %) |
| `assert_admitted_disposition_consistency` | Share of `hadm_id` on non-ADMITTED stays | warn > 15 % (demo: 22/172) |
| `assert_fact_reconciliation` | staging counts = fact counts + documented exclusions | error |
| dbt **unit tests** | Stage arithmetic, blood-gas exclusion, shift assignment, care-unit attribution boundary (`[intime, outtime)`), target flag | error |

### 13.3 Profiling / monitoring (Python → `dq.check_results`)
- Null rates: acuity (demo 6.8 %), `storetime` (0.9 %), `hadm_id` on labs (26.4 %), `order_provider_id` (84.4 %; informational).
- Plausibility: ED LOS > 72 h (demo 2), lab TAT > 7 days (demo 11 rows), zero-minute lab TAT (237).
- Unattributed specimen share (demo 14.7 %). Specimens without results.
- Distribution stability **between demo and full** (KS / PSI on LOS and lab TAT). Era drift on full data. No calendar drift checks: invalid under per-patient shifting.
- Source checksums (SHA-256) recorded on every ingest. Run recency stands in for freshness for this static dataset.

---

## 14. Blueprint amendments required (record as ADRs in Phase 2)

1. **ADR-001 Dataset:** Option B (this document).
2. **ADR-002 Time semantics:** no calendar trends, previous-period or day-of-week analyses on MIMIC. Replace with segment and era comparisons. Remove `dim_date` for MIMIC and use `dim_era` + `dim_time_of_day`.
3. **ADR-003 Workflow scope:** lab stages limited to collection → result available. ED stages limited to arrival → admission (proxy) → departure, plus the parallel milestones (first lab, first med). `dim_department` becomes `dim_care_unit`. `dim_encounter_type` becomes `dim_arrival_mode`.
4. **ADR-004 Data handling:** the Public Portfolio Data Policy (§9), including keeping credentialed data off the OneDrive-synced folder and the LLM restriction.

---

## 15. What we still need before coding (Phase 2 prerequisites)

1. **PhysioNet credentialing (user action):** PhysioNet account → credentialing application → CITI "Data or Specimens Only Research" → sign the DUAs for MIMIC-IV and MIMIC-IV-ED. Phase 2–5 can proceed on the demos meanwhile.
2. **Approve the blueprint amendments** (§14), especially dropping calendar trends.
3. **Target sources:** choose cited reference targets (or keep them explicitly labelled demo targets) for ED LOS, admission dwell and STAT/ROUTINE lab TAT.
4. **Local secure storage location** for credentialed data outside OneDrive (e.g. `D:\h-analyze-data\`) with disk encryption.
5. **On access to the full data:** check the schema of MIMIC-IV v3.1 against the v2.2 demo, and the ED/hosp overlap (2011–2019).
6. ~~Read the full ODbL 1.0 text~~ **Done in Phase 2** (§9, attribution row).
7. ~~Re-check PhysioNet's current LLM guidance~~ **Done in Phase 2**: the 2025-09-24 guidance applies (§3 B, LLM row). Re-check again before Phase 6.
8. Optional: confirm the time-of-day preservation inference with the MIMIC documentation or maintainers.

---

## 16. Sources (retrieved 2026-12-17)

**MIMIC / PhysioNet**
- MIMIC-IV-ED Demo v2.2: https://physionet.org/content/mimic-iv-ed-demo/2.2/
- MIMIC-IV-ED v2.2: https://physionet.org/content/mimic-iv-ed/2.2/
- MIMIC-IV Clinical Database Demo v2.2: https://physionet.org/content/mimic-iv-demo/2.2/
- MIMIC-IV (latest, v3.1): https://physionet.org/content/mimiciv/
- MIMIC-IV v2.2 (de-identification methods): https://physionet.org/content/mimiciv/2.2/
- PhysioNet Credentialed Health Data Use Agreement 1.5.0: https://physionet.org/content/mimic-iv-ed/view-dua/2.2/
- PhysioNet responsible use of credentialed data with online services/LLMs (2023, superseded): https://physionet.org/news/post/gpt-responsible-use
- PhysioNet "Use of MIMIC Data with Large Language Models and Online Services" (2025-09-24, current): https://physionet.org/news/post/llm-responsible-use/
- ODbL summary: https://opendatacommons.org/licenses/odbl/summary/ · full text (read in Phase 2): https://opendatacommons.org/licenses/odbl/1-0/
- MIMIC-IV docs: https://mimic.mit.edu/docs/iv/modules/hosp/labevents.html · d_labitems.html · admissions.html · transfers.html · poe.html · https://mimic.mit.edu/docs/iv/modules/ed/edstays.html · triage.html · vitalsign.html · pyxis.html · diagnosis.html
- What's new in MIMIC-IV (date-shift change): https://mimic.mit.edu/docs/iv/about/whatsnew.html
- Demo files: https://physionet.org/files/mimic-iv-ed-demo/2.2/ and https://physionet.org/files/mimic-iv-demo/2.2/ (with `SHA256SUMS.txt`)

**Other candidates**
- MC-MED: https://physionet.org/content/mc-med/
- NHAMCS documentation: https://cdc.gov/nchs/nhamcs/documentation · 2022 ED file documentation: https://ftp.cdc.gov/pub/HEALTH_STATISTICS/NCHS/Dataset_Documentation/NHAMCS/doc22-ed-508.pdf
- CMS OP-18b / ECAT context: https://www.chartis.com/sites/chartis/files/documents/fact_sheet_what_is_the_new_cms_ecat_measure.pdf · https://ecqi.healthit.gov/upcoming-emergency-care-access-and-timeliness-ecat-ecqm-hospital-oqr-program
- NHS England A&E statistics: https://www.england.nhs.uk/statistics/statistical-work-areas/ae-waiting-times-and-activity/
- Sepsis Cases – Event Log: https://data.4tu.nl/articles/_/12707639/1 · 4TU General Terms of Use: https://doi.org/10.4121/resource:terms_of_use
- HDR UK lab TAT dataset: https://healthdatagateway.org/en/dataset/162
- Moon et al. 2019 (KTAS): https://doi.org/10.1371/journal.pone.0216972

---

## Appendix: demo profiling summary [DATA]

| Measure | Value |
|---|---|
| ED stays / subjects | 222 / 64 |
| ED LOS median / P90 | 351 / 943 min |
| Disposition | ADMITTED 150, HOME 60, TRANSFER 5, OTHER 2, LAMA 2, LWBS 2, ELOPED 1 |
| Arrival mode | AMBULANCE 133, WALK IN 75, UNKNOWN 13, OTHER 1 |
| Acuity | ESI1 18, ESI2 97, ESI3 90, ESI4 2, missing 15 |
| Median LOS by acuity | ESI1 262, ESI2 358, ESI3 400, ESI4 500 min |
| Admitted: arrival→admission / admission→departure (medians) | 264 / 85 min |
| Lab rows / specimens / items | 107,727 / 11,122 / 498 |
| Lab categories (rows) | Hematology 51,273 · Chemistry 47,125 · Blood Gas 9,329 |
| Specimen collect→first result (all eligible non-blood-gas specimens, n = 9,202) | STAT 59 / 119 · ROUTINE 79 / 293 (median / P90 min; corrected in v1.1) |
| …same, specimens collected during a hospital transfer interval only | STAT 59 / 118 · ROUTINE 73 / 151 (the v1.0 figures) |
| ED specimens collect→first result | 45 / 84 min (care unit = Emergency Department) |
| Medicine ward specimens collect→first result | 84 / 165 min |
| Anchor year groups (demo) | 2011–2013: 43 patients · 2014–2016: 57 patients |

*These figures come from the 100-patient open demo and are illustrative only. They are not findings about BIDMC operations.*
