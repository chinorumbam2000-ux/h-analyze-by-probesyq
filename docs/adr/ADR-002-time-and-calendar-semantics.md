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

- **dbt test `assert_no_calendar_derivations_in_marts` (error).** Fails the build if any column in the `intermediate`, `core` or `ops` schemas is DATE-typed or named like date/weekday/week/dow/month/quarter/season/year/calendar. The only allowed exception is `anchor_year_group`. Since Phase 3 it also fails if a `core` or `ops` TIMESTAMP column is not named `*_shifted`; the one exception is `pipeline_run_completed_at`, which is the run time of this pipeline, not patient data. Future API and dashboard layers read only from these schemas.
- **pytest `test_no_calendar_columns_in_analytical_layers`** repeats the name check on the fixture build.
- The fact's column documentation states the shifted-calendar meaning.
- Phase 5 rule: the metric API will offer no date-grain or date-filter parameters for MIMIC sources. Date pickers are replaced by segment and era selectors.

## Consequences

- The blueprint's Executive View trend line and the "change vs previous period" KPI must be redesigned in Phase 5, as segment comparisons and distributions.
- Python drift monitoring compares demo vs full and era vs era, never month vs month.

## Revision 1 (Phase 3, 2026-12-17)

**`dim_time_of_day` is built.** It has one row per hour (0–23), with an hour label, the configured shift (`seed_shifts.csv`) and the day-part (`seed_day_parts.csv`). The shifts are Day 07–15, Evening 15–23 and Night 23–07. They are an analytical convention, not BIDMC's staffing pattern. The dimension has no weekday, month or date columns. Every fact exposes an hour-of-day key into it (`start_hour_of_day`, `arrival_hour_of_day`, `collection_hour_of_day`, `path_start_hour_of_day`).

**`dim_era` is deferred, not built.** Decision 3 required the exact event-level era derivation to be specified first. The check found:

- `anchor_year_group` is the real 3-year window containing the patient's shifted `anchor_year`. The MIMIC documentation's example is anchor year 2153 with group 2008–2010, where an admission in shifted 2154 falls in 2009–2011. An event's era is therefore the anchor group **plus** the event's shifted-year offset from `anchor_year`.
- Different patients produce **overlapping** windows (2009–2011, 2010–2012, …), not a fixed set of buckets. A dimension needs a rule for overlapping windows: for example, assign by the window's start year, or report only windows that align to MIMIC's published groups. That rule must be agreed and tested on the full data.
- The demo has 100 patients and two groups. Era comparisons are never shown on it anyway (decision 3).

Method for full data, to be built with an ADR-002 revision before any era chart exists:

1. Compute `event_year_offset = year(event_ts_shifted) - anchor_year_shifted`. This is a difference between two shifted years from the same patient, so it is valid.
2. Compute `event_era_start = anchor_group_start + event_year_offset`.
3. Map overlapping windows to a reporting era by an explicit, tested rule.
4. Expose only the era label, never the shifted year.

Until then no model exposes an era derived from events. `anchor_year_group` remains in staging only.
