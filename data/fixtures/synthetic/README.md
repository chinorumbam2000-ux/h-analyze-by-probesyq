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
| Valid ED stays | stays 1001, 1002, 1004, 1005, 1006, 1007 | Eligible ED LOS: 240, 150, 360, 360, 60, 600 min |
| Negative ED duration | stay 1003 (out before in) | `negative_duration`, warn test fires |
| Missing triage acuity | stay 1006 | `acuity` NULL, flagged |
| Valid lab TAT | specimens 7001, 7002, 7004, 7005, 7008, 7009, 7010 | First result: 30, 75, 45, 90, 0, 120, 11520 min |
| Missing timestamp | specimen 7003 (no storetime on any result) | `missing_end_timestamp` |
| Negative lab duration | specimen 7007 | `negative_duration`, warn test fires |
| Unsupported category | specimen 7006 (Blood Gas) | `point_of_care_like` |
| Ambiguous mapping | specimen 7004 collected inside overlapping stays 1004 and 1005 | `ambiguous_stay_match`, no stay assigned, warn test fires |
| Duplicate event | specimen 7005: item 9001 recorded twice | `duplicate_specimen_item` flag, warn test fires; TAT counted once |
| Partial missing storetime | specimen 7009 | eligible, `has_partial_missing_storetime` |
| Zero duration | specimen 7008 | eligible, `is_zero_duration` |
| Over review threshold | specimen 7010 (8 days) | eligible, `exceeds_review_threshold` |

Expected statistics (tested in `tests/test_fixture_pipeline.py`):

- ED LOS, eligible n = 6: median **300**, P90 **480** min
- Lab collection → first result, eligible n = 7: median **75**, P90 **4680** min
