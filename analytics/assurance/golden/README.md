# Golden expectations (hand-derived)

These files hold the expected results for the two golden input files. They were derived by hand from the rules in `../statistical-contract.yml` (version 1.0.0), not by running either engine.

| Expected values | Input file |
|---|---|
| `lab_golden.expected.json` | `data/fixtures/synthetic/assurance/lab_golden.csv` |
| `ed_golden.expected.json` | `data/fixtures/synthetic/assurance/ed_golden.csv` |

All of the following must reproduce every value here exactly, or within the contract tolerance for non-integers:
- the reference implementation (`tests/test_reference_oracle.py`);
- the workspace engine, from CSV, XLSX and Parquet copies (`web/tests/unit/workspace/assurance.golden.test.ts`).

Quantiles use type 7: sort the eligible values x₀ … xₙ₋₁; h = p × (n − 1), j = ⌊h⌋, g = h − j; Q(p) = xⱼ + g × (xⱼ₊₁ − xⱼ).

The files are synthetic. No row describes a real patient, specimen or encounter.

## Lab file: collection → result (primary measure, target 120 min)

### Row accounting

There are 23 source rows. 4 are excluded at row level:
- the row with a blank `specimen_id`: `missing_identifier`;
- the second `L1006`, an exact repeat: `duplicate_record`, the first copy is kept;
- both `L1020` rows, the same id with different result times: `conflicting_duplicate`.

That leaves a population of 19. Of these, 4 are not eligible for collection → result:
- `L1015`: no result time, `missing:result_time`;
- `L1016`: no collection time, `missing:collection_time`;
- `L1022`: result "pending", `malformed:result_time`;
- `L1017`: result 09:50, before collection 10:00, `negative_duration`.

So the population of 19 has 15 eligible rows. Excluded rows = 4 + 4 = 8.

Flagged rows (eligible on the primary measure, with an issue on any measure) = 3:
- `L1005`: zero durations;
- `L1013`: 3-day result, `extreme_duration`;
- `L1023`: collection → receipt is negative, so the row is `out_of_sequence` and has a measure-level exclusion.

Ready rows = 23 − 8 − 3 = 12.

### Eligible durations (minutes)

| Specimen | Minutes |
|---|---|
| L1005 | 0 |
| L1001 | 20 |
| L1002 | 30 |
| L1023 | 35 |
| L1003 | 40 |
| L1006 | 45 |
| L1014 | 50 |
| L1004 | 60 |
| L1007 | 60 |
| L1008 | 75 |
| L1009 | 90 |
| L1010 | 120 |
| L1011 | 150 |
| L1012 | 180 |
| L1013 | 4,320 (3 days) |

Sorted: 0, 20, 30, 35, 40, 45, 50, 60, 60, 75, 90, 120, 150, 180, 4320.

| Statistic | Derivation | Value |
|---|---|---|
| n | | 15 |
| median | h = 7 → x₇ | 60 |
| P10 | h = 1.4 → 20 + 0.4 × 10 | 24 |
| P25 | h = 3.5 → 35 + 0.5 × 5 | 37.5 |
| P75 | h = 10.5 → 90 + 0.5 × 30 | 105 |
| P90 | h = 12.6 → 150 + 0.6 × 30 | 168 |
| mean | 5,275 / 15 | 351.666… |
| min / max | | 0 / 4,320 |
| within target (≤ 120) | 12 / 15 | 0.8 |

**Groups.** Priority groups are STAT, ROUTINE and blank (`__none__`, for `L1014`):
- STAT: n 5, values 0, 20, 30, 40, 60; median 30, P90 = 40 + 0.6 × 20 = 52.
- ROUTINE: n 9, values 35, 45, 60, 75, 90, 120, 150, 180, 4320; median 90, P90 = 180 + 0.2 × 4140 = 1008.

### Stages

Complete paths are rows where both collection → receipt and receipt → result are eligible. That is 14 rows: the 15 eligible rows except `L1023`, whose receipt is before collection.

| Stage | Total | Mean | Share |
|---|---|---|---|
| collection → receipt | 5 + 10 + 10 + 20 + 0 + 15 + 20 + 30 + 30 + 60 + 30 + 60 + 120 + 10 = 420 | 420 / 14 = 30 | 420 / 5,240 = 0.0802 |
| receipt → result | 5,240 − 420 = 4,820 (5,240 = 5,275 − 35, the path time of the 14 paths) | 4,820 / 14 = 344.29 | 0.9198 |

A bottleneck is not named: 14 complete paths is below the minimum of 20.

## ED file: arrival → departure (primary measure, target 240 min)

### Row accounting

There are 19 source rows. 3 are excluded at row level:
- the second `E004`: exact repeat;
- both `E016` rows: conflicting departure times.

That leaves a population of 16. Of these, 2 are not eligible:
- `E012`: no departure;
- `E014`: departure 12:30, before arrival 13:00.

So 14 rows are eligible. Excluded = 3 + 2 = 5.

Flagged = 3:
- `E013`: no provider time, a measure-level exclusion on arrival → provider;
- `E018`: zero duration;
- `E019`: 2-day stay, extreme duration.

Ready = 19 − 5 − 3 = 11.

### Eligible durations (minutes)

Sorted: 0 (E018), 120 (E010), 150 (E008), 165 (E011), 180 (E003), 200 (E004), 210 (E009), 240 (E005), 260 (E007), 300 (E001), 330 (E013), 420 (E002), 480 (E006), 2880 (E019).

| Statistic | Derivation | Value |
|---|---|---|
| n | | 14 |
| median | h = 6.5 → (210 + 240) / 2 | 225 |
| P10 | h = 1.3 → 120 + 0.3 × 30 | 129 |
| P25 | h = 3.25 → 165 + 0.25 × 15 | 168.75 |
| P75 | h = 9.75 → 300 + 0.75 × 30 | 322.5 |
| P90 | h = 11.7 → 420 + 0.7 × 60 | 462 |
| mean | 5,935 / 14 | 423.93 |
| within target (≤ 240) | 8 / 14 | 0.5714 |

### Stages

Complete paths (arrival → provider and provider → departure both eligible) = 13: the 14 eligible rows except `E013`, which has no provider time.

| Stage | Total | Mean | Share |
|---|---|---|---|
| arrival → provider | 20 + 10 + 30 + 45 + 60 + 40 + 50 + 90 + 120 + 30 + 35 + 0 + 30 = 560 | 43.08 | 560 / 5,605 = 0.0999 |
| provider → departure | 5,605 − 560 = 5,045 (5,605 = 5,935 − 330) | 388.08 | 0.9001 |

A bottleneck is not named: 13 complete paths is below the minimum of 20.
