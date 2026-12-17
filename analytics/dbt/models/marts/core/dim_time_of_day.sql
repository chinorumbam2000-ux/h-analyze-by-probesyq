-- Grain: one row per hour of day (0-23).
-- The ONLY time dimension H-Analyze exposes (ADR-002). MIMIC shifts every patient's
-- dates by a different offset but preserves clock time, so hour of day, configured
-- shift and day-part are valid; weekday, month, date and season are not and are absent.
-- Shift boundaries come from seed_shifts (an analytical convention, not the hospital's
-- staffing pattern); a shift whose end hour is below its start hour wraps midnight.
with hours as (
    select cast(range as integer) as hour_of_day from range(0, 24)
),

shifts as (
    select * from {{ ref('seed_shifts') }}
),

day_parts as (
    select * from {{ ref('seed_day_parts') }}
)

select
    hours.hour_of_day,
    lpad(cast(hours.hour_of_day as varchar), 2, '0') || ':00-'
        || lpad(cast(hours.hour_of_day as varchar), 2, '0') || ':59' as hour_label,
    shifts.shift_code,
    shifts.display_label                                   as shift_label,
    shifts.sort_order                                      as shift_sort_order,
    day_parts.day_part_code,
    day_parts.display_label                                as day_part_label,
    day_parts.sort_order                                   as day_part_sort_order
from hours
left join shifts
    on case
        when shifts.start_hour < shifts.end_hour_exclusive
            then hours.hour_of_day >= shifts.start_hour
                 and hours.hour_of_day < shifts.end_hour_exclusive
        else hours.hour_of_day >= shifts.start_hour
             or hours.hour_of_day < shifts.end_hour_exclusive
    end
left join day_parts
    on hours.hour_of_day >= day_parts.start_hour
    and hours.hour_of_day < day_parts.end_hour_exclusive
