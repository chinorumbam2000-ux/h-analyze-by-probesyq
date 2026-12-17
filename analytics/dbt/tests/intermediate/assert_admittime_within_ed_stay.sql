-- Time-sequence check for the admission milestone: for stays in the admitted population
-- the hospital admission time should fall inside the ED stay. Violations are kept; the
-- affected interval is excluded as negative_duration. Severity warn.
-- Demo baseline: 1 stay with admittime before ED arrival, 0 after departure.
{{ config(severity='warn') }}
select stay_id, intime_ts, admittime_ts, outtime_ts
from {{ ref('int_ed_stays__enriched') }}
where is_in_admitted_population
  and (is_admittime_before_arrival or is_admittime_after_departure)
