-- Phase 1 test: result availability must not precede collection. Severity warn:
-- rows are kept; affected specimens surface as negative_duration. Demo baseline: 0.
{{ config(severity='warn') }}
select labevent_id, specimen_id, charttime_ts, storetime_ts
from {{ ref('stg_mimic_hosp__labevents') }}
where is_storetime_before_charttime
