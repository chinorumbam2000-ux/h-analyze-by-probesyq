# ADR-003: Supported workflow stages

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-17 |
| Amends | Master Blueprint §4.1–§4.2 (canonical events and stages), §2 (informatics user value), §6.2 `dim_department`, `dim_encounter_type` |
| Evidence | [dataset-selection.md](../dataset-selection.md) §4 |

## Context

The blueprint describes a full laboratory workflow: ordered, collected, received, testing started, resulted, verified, transmitted, available. It also describes a full ED workflow: arrived, triaged, provider seen, disposition, departed. The selected MIMIC sources record only part of either.

## Decision

H-Analyze models **only stages whose timestamps exist in the source**, and states the meaning the source documentation gives them.

### Supported canonical events

These are configured in `analytics/dbt/seeds/seed_event_type_map.csv`.

| Canonical event | Source field | Documented meaning | Status |
|---|---|---|---|
| `ED_ARRIVED` | `edstays.intime` | Start of the ED stay | Active |
| `ED_DEPARTED` | `edstays.outtime` | End of the ED stay | Active |
| `LAB_SPECIMEN_COLLECTED` | `labevents.charttime` | "usually the time at which the specimen was acquired" | Active |
| `LAB_RESULT_AVAILABLE` | `labevents.storetime` | "the time at which the measurement was made available in the laboratory system" | Active |
| `HOSP_ADMITTED` | `admissions.admittime` (via `edstays.hadm_id`) | "the date and time the patient was admitted to the hospital". **Not** documented as the admit order or decision time, so it is a proxy | **Active (Phase 3)**, for admitted stays only |
| `ED_LAB_SPECIMEN_COLLECTED` | `labevents.charttime` of specimens attributed to the stay | Collection time of a specimen linked to the stay by the ED time-window rule | **Active (Phase 3)** |
| `ED_PYXIS_MED_CHARTED` | `pyxis.charttime`, rows inside the stay window | "the time at which the medication was charted, which is the closest approximation to the time the medication was administered". A Pyxis **dispensing-system** record. | **Active (Phase 3)** |

Wording rule for Pyxis: the event is "Pyxis medication charting". It is never called "medication administration" or "medication administered", because the source is a dispensing system and MIMIC calls `charttime` only an *approximation* of administration (ADR-006).

### Supported TAT definitions

These are configured in `seed_tat_definitions.csv`.

| Code | Interval | Support | Status |
|---|---|---|---|
| `ED_ARRIVAL_TO_DEPARTURE` | ED_ARRIVED → ED_DEPARTED | Directly derivable | Built (Phase 2) |
| `LAB_COLLECT_TO_FIRST_RESULT` | LAB_SPECIMEN_COLLECTED → first LAB_RESULT_AVAILABLE | Directly derivable | Built (Phase 2) |
| `LAB_COLLECT_TO_LAST_RESULT` | … → last LAB_RESULT_AVAILABLE | Directly derivable | **Built (Phase 3).** Partial specimens excluded (`incomplete_result_set`; ADR-006 §4) |
| `LAB_FIRST_TO_LAST_RESULT` | first → last LAB_RESULT_AVAILABLE (result spread) | Directly derivable | **Built (Phase 3)** |
| `LAB_RESULT_COLLECT_TO_AVAILABLE` | per result row: collection → available | Directly derivable | **Built (Phase 3)** |
| `ED_ARRIVAL_TO_ADMISSION` | ED_ARRIVED → HOSP_ADMITTED | Linkage, proxy | **Built (Phase 3)**, admitted population |
| `ED_ADMISSION_TO_DEPARTURE` | HOSP_ADMITTED → ED_DEPARTED | Linkage, proxy (boarding proxy) | **Built (Phase 3)**, admitted population |
| `ED_ARRIVAL_TO_FIRST_LAB_COLLECTION` | ED_ARRIVED → first ED_LAB_SPECIMEN_COLLECTED | Linkage required (time window) | **Built (Phase 3)** |
| `ED_ARRIVAL_TO_FIRST_PYXIS_MED_CHART` | ED_ARRIVED → first ED_PYXIS_MED_CHARTED | Directly derivable | **Built (Phase 3)** |

### Explicitly NOT supported (no source field)

H-Analyze must not describe MIMIC as providing any of these:

- **Laboratory:** order → collection (no documented key between `poe` and `labevents`); LIS accession or specimen receipt; analyzer processing or testing start; result verification or release; interface transmission (e.g. HL7); downstream EHR availability.
- **ED:** triage time (`triage` has no timestamp), provider-seen time, disposition-decision time.

MIMIC is **not** a LIS audit log. `storetime` must always be labelled "result available in the laboratory system". It must never be called "verified", "released", "reported" or "resulted to the EHR".

### Dimensions

- `dim_department` becomes `dim_care_unit` (`transfers.careunit`, plus `UNATTRIBUTED`, `AMBIGUOUS` and `UNNAMED` members; built in Phase 3).
- `dim_encounter_type` becomes `dim_arrival_mode` (`edstays.arrival_transport`).

### Scope rule: point-of-care-like testing

Blood Gas specimens (all with NULL priority and a median collection→result of 2 min in the demo) behave like point-of-care testing. They are excluded from central-lab TAT with the reason `point_of_care_like` (`seed_lab_category_rules.csv`) and remain countable in reconciliation.

## Consequences

- The Lab Informatics and Clinical Informatics value statements narrow to "result availability by priority, category, care setting and hour". Interface-delay analysis is not possible with MIMIC.
- Stage decomposition exists only for pathways whose stages are source-supported and contiguous. Since Phase 3 there are two:
  - the admitted ED pathway: arrival → admission proxy → departure;
  - the lab specimen result pathway: collection → first result → last result.

  They are configured in `seed_workflow_pathways.csv` and `seed_workflow_stages.csv`. Means and sums decompose; medians do not (ADR-006 §9).
- Adding a stage requires a new source field, a new row in `seed_event_type_map.csv` with its documented meaning, and an ADR update.

## Revision 1 (Phase 3, 2026-12-17)

Phase 3 activated `HOSP_ADMITTED` and the configured definitions, and added the two parallel ED milestones and the per-result definition (tables above). Rules for these are in ADR-006: populations, the partial-results rule, the admission population, first lab, Pyxis wording and care-unit attribution. No new stage was invented: every active event is a source timestamp with its documented meaning in `seed_event_type_map.csv`.
