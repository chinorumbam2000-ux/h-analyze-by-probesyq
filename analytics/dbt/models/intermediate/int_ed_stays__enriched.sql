-- Grain: one row per ED stay. Adds triage acuity (no triage time exists).
with stays as (
    select * from {{ ref('stg_mimic_ed__edstays') }}
),

triage as (
    select * from {{ ref('stg_mimic_ed__triage') }}
)

select
    stays.stay_id,
    stays.subject_id,
    stays.hadm_id,
    stays.has_hadm_id,
    stays.intime_ts,
    stays.outtime_ts,
    stays.arrival_transport,
    stays.disposition,
    triage.acuity,
    triage.stay_id is not null                         as has_triage_row,
    coalesce(triage.is_acuity_missing, true)           as is_acuity_missing,
    stays.is_outtime_before_intime
from stays
left join triage
    on stays.stay_id = triage.stay_id
