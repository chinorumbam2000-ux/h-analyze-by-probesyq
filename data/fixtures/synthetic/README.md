# Synthetic test fixtures

Every row in this folder is **hand-written synthetic data**. Nothing here was copied
from MIMIC or any other real dataset. The files copy only the *column layout* of the
MIMIC demo tables, so the dbt pipeline runs on them unchanged (`h-analyze build
--target fixtures`).

Safeguards (enforced by `h-analyze check-leaks` in CI):

- `subject_id`, `hadm_id` and `stay_id` values are below 1,000,000. Real MIMIC ids are
  8-digit numbers.
- Dates are in 2001. Real MIMIC shifted dates fall in roughly 2110–2214.
- Free-text fields contain placeholder text only.

## Scenarios covered

| Scenario | Rows | Expected outcome |
|---|---|---|
| Valid ED stays | stays 1001, 1002, 1004–1009 | Eligible ED LOS: 240, 150, 360, 360, 60, 600, 240, 660 min |
| Negative ED duration | stay 1003 (out before in) | `negative_duration`, warn test fires |
| Missing triage acuity | stay 1006 | acuity `NOT_RECORDED` |
| Admitted stays | 1001, 1007, 1008 (ADMITTED + linked admission) | arrival → admission 180, 480; admission → departure 60, 120, 300 |
| Admission before arrival | stay 1008 (admittime 07:00, arrival 08:00) | arrival → admission `negative_duration`; warn test fires; path incomplete |
| hadm_id but not admitted | stay 1009 (`EU OBSERVATION`, disposition HOME) | `hadm_disposition_mismatch`, outside the admitted population, warn test fires |
| First lab in ED | stays 1001, 1002, 1004, 1006, 1007 | 30, 30, 60, 30, 60 min; 1005 has only an ambiguous specimen → not in population |
| Pyxis charting | 1001 (08:45, 09:30), 1002 (22:00 before arrival, 23:15), 1004 (08:10), 1007 (18:00 after departure) | 45, 45, 10 min; 2 rows outside the stay, warn test fires; 1007 not in population |
| Valid lab TAT | specimens 7001, 7002, 7004, 7005, 7008, 7009, 7010, 7011 | First result: 30, 75, 45, 90, 0, 120, 11520, 40 min |
| Missing timestamp | specimen 7003 (no storetime on any result) | `missing_end_timestamp`; result spread `missing_start_timestamp` |
| Negative lab duration | specimen 7007 | `negative_duration`, warn test fires |
| Unsupported category | specimen 7006 (Blood Gas) | `point_of_care_like` |
| Ambiguous ED mapping | specimen 7004 inside overlapping stays 1004 and 1005 | `ambiguous_stay_match`, no stay, warn test fires |
| Ambiguous care unit | specimen 7004 inside overlapping transfers (ED 08–14, Medicine 12–20) | `ambiguous_care_unit_match`, care unit `AMBIGUOUS`, warn test fires |
| Boundary specimen | 7011 collected at 12:00, the end of ED stay 1001 and the move to Medicine | ED-attributed to 1001 (closed window) and care unit Medicine (half-open interval) |
| Duplicate event | specimen 7005: item 9001 recorded twice | `duplicate_specimen_item` flag, warn test fires; TAT counted once |
| Partial missing storetime | specimen 7009 | `partial`: first result eligible (120); last result and spread `incomplete_result_set` |
| Zero duration | specimen 7008 | eligible, `is_zero_duration_flagged` (not flagged for result spread) |
| Over review threshold | specimen 7010 (8 days) | eligible, `exceeds_review_threshold` |

Expected statistics (tested in `tests/test_fixture_pipeline.py`):

- ED LOS, eligible n = 8: median **300**, P90 **618** min
- Lab collection → first result, eligible n = 8: median **60**, P90 **3540** min (STAT 40, ROUTINE 90)
- Admitted pathway complete paths: 1001, 1007; mean stages 330 + 90 = mean LOS 420
