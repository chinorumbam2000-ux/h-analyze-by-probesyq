-- Phase 1 test: ED stay chronology. Severity warn: offending stays are KEPT and
-- excluded from TAT as negative_duration (reason code), not dropped. Demo baseline: 0.
{{ config(severity='warn') }}
select stay_id, intime_ts, outtime_ts
from {{ ref('stg_mimic_ed__edstays') }}
where is_outtime_before_intime
