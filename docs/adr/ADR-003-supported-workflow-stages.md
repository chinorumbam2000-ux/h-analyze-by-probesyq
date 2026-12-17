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
| `HOSP_ADMITTED` | `admissions.admittime` (via `edstays.hadm_id`) | Hospital admission time. **Not** documented as the admit order or decision time, so it is a proxy | Configured; activated in Phase 3 |

Parallel milestones identified in Phase 1, to be added in Phase 3: first lab collection inside the ED window (time-window linkage) and first medication dispense (`pyxis.charttime`).

### Supported TAT definitions

These are configured in `seed_tat_definitions.csv`.

| Code | Interval | Support | Phase 2 |
|---|---|---|---|
| `ED_ARRIVAL_TO_DEPARTURE` | ED_ARRIVED → ED_DEPARTED | Directly derivable | **Built** |
| `LAB_COLLECT_TO_FIRST_RESULT` | LAB_SPECIMEN_COLLECTED → first LAB_RESULT_AVAILABLE | Directly derivable | **Built** |
| `LAB_COLLECT_TO_LAST_RESULT` | … → last LAB_RESULT_AVAILABLE | Directly derivable | Configured. Needs a rule for 199 demo specimens with some results lacking `storetime` |
| `ED_ARRIVAL_TO_ADMISSION` | ED_ARRIVED → HOSP_ADMITTED | Linkage, proxy | Configured |
| `ED_ADMISSION_TO_DEPARTURE` | HOSP_ADMITTED → ED_DEPARTED | Linkage, proxy (boarding proxy) | Configured |

### Explicitly NOT supported (no source field)

H-Analyze must not describe MIMIC as providing any of these:

- **Laboratory:** order → collection (no documented key between `poe` and `labevents`); LIS accession or specimen receipt; analyzer processing or testing start; result verification or release; interface transmission (e.g. HL7); downstream EHR availability.
- **ED:** triage time (`triage` has no timestamp), provider-seen time, disposition-decision time.

MIMIC is **not** a LIS audit log. `storetime` must always be labelled "result available in the laboratory system". It must never be called "verified", "released", "reported" or "resulted to the EHR".

### Dimensions

- `dim_department` becomes `dim_care_unit` (`transfers.careunit`, including "unattributed").
- `dim_encounter_type` becomes `dim_arrival_mode` (`edstays.arrival_transport`).

### Scope rule: point-of-care-like testing

Blood Gas specimens (all with NULL priority and a median collection→result of 2 min in the demo) behave like point-of-care testing. They are excluded from central-lab TAT with the reason `point_of_care_like` (`seed_lab_category_rules.csv`) and remain countable in reconciliation.

## Consequences

- The Lab Informatics and Clinical Informatics value statements narrow to "result availability by priority, category, care setting and hour". Interface-delay analysis is not possible with MIMIC.
- Stage decomposition is exact only for the admitted ED pathway (arrival → admission proxy → departure).
- Adding a stage requires a new source field, a new row in `seed_event_type_map.csv` with its documented meaning, and an ADR update.
