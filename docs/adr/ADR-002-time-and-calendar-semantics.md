# ADR-002: Time and calendar semantics

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-17 |
| Amends | Master Blueprint §5 (timestamp conventions), §6.2 `dim_date`, §6.4 date-grain marts, §7 M11/M12, §9 trends, day-of-week heatmap and comparison periods |
| Evidence | [dataset-selection.md](../dataset-selection.md) §5.3 |

## Context

MIMIC de-identification gives each patient a single random date shift: "A single date shift was assigned to each subject_id". Intervals *within* a patient are preserved, but "distinct patients are not temporally comparable". Demo dates span the years 2110–2202. MIMIC also states: "Instead of releasing the day of the week and the season, we have released the approximate year of patient admission" (`anchor_year_group`, a real 3-year window).

The shift is "an offset measured in days". A whole-day offset leaves clock time unchanged. Phase 1 confirmed this empirically on the demo: routine lab collections peak at 05:00–06:00 (morning draws), and ED arrivals are lowest overnight. That hour-of-day validity is an **inference** supported by data, not an explicit documented guarantee.

## Decision

1. **Forbidden on MIMIC data:** calendar date, weekday, week, month, quarter, season and year trends; "previous period" and "same period last year" comparisons; day-of-week heatmaps. They must never be presented as real operational patterns, on demo or full data.
2. **Allowed:**
   - **Hour of day and shift.** Labelled in the product as "valid because MIMIC shifts dates by whole days (inference confirmed empirically)".
   - **Segment comparisons:** acuity, disposition, arrival mode, lab priority, lab category, care setting and hour.
3. **Era comparisons (full data only):** by `anchor_year_group` (3-year windows), following MIMIC's documented semantics. They are never shown on the demo, which has only two groups and small n. The exact era derivation for an event (anchor year plus the event's offset) will be specified and tested before `mart_tat_by_era` is built.
4. **Naming and modelling:**
   - Staging timestamps keep their source names with a `_ts` suffix.
   - Fact timestamps are named `*_ts_shifted` to signal that they are not real calendar times.
   - `dim_date` is replaced by `dim_time_of_day` (+ shifts) and `dim_era`.
   - Analytical layers expose `start_hour_of_day`, never a derived calendar part.
5. **Timezone:** the timezone is not documented. Timestamps are treated as naive local clock times. Durations are computed from epoch differences of those naive values (`minutes_between` macro). Daylight-saving transitions cannot be detected after the shift. This is a documented limitation, accepted.
6. **Comparison metric:** `change_vs_previous` (M11/M12) is replaced by `segment_gap` (segment vs baseline or a reference segment). On full data, `era_change` is added.

## Enforcement (so dashboards cannot expose invalid calendar analysis by accident)

- **dbt test `assert_no_calendar_derivations_in_marts` (error).** Fails the build if any column in the `core` or `ops` schemas is DATE-typed or named like date/weekday/week/dow/month/quarter/season/year/calendar. The only allowed exception is `anchor_year_group`. Future API and dashboard layers read only from these schemas.
- The fact's column documentation states the shifted-calendar meaning.
- Phase 5 rule: the metric API will offer no date-grain or date-filter parameters for MIMIC sources. Date pickers are replaced by segment and era selectors.

## Consequences

- The blueprint's Executive View trend line and the "change vs previous period" KPI must be redesigned in Phase 5, as segment comparisons and distributions.
- Python drift monitoring compares demo vs full and era vs era, never month vs month.
