-- Grain: one row per ED stay.
-- Adds triage acuity (triage has no time), the hospital-admission linkage and the
-- governed dimension keys. Admission linkage: edstays.hadm_id -> admissions (same
-- patient, tested in staging). A stay is in the admitted population only when the
-- disposition is ADMITTED AND the linked admission exists; a hadm_id with any other
-- disposition (mostly observation admissions discharged home) is flagged, not assumed.
with stays as (
    select * from {{ ref('stg_mimic_ed__edstays') }}
),

triage as (
    select * from {{ ref('stg_mimic_ed__triage') }}
),

admissions as (
    select hadm_id, subject_id, admittime_ts, admission_type
    from {{ ref('stg_mimic_hosp__admissions') }}
),

joined as (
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
        stays.is_outtime_before_intime,
        admissions.hadm_id is not null                     as has_linked_admission,
        admissions.admittime_ts,
        admissions.admission_type
    from stays
    left join triage
        on stays.stay_id = triage.stay_id
    left join admissions
        on stays.hadm_id = admissions.hadm_id
        and stays.subject_id = admissions.subject_id
)

select
    *,
    coalesce(disposition = 'ADMITTED', false)              as is_admitted_disposition,
    coalesce(disposition = 'ADMITTED', false) and has_linked_admission
                                                           as is_in_admitted_population,
    has_linked_admission and coalesce(disposition <> 'ADMITTED', true)
                                                           as is_hadm_disposition_mismatch,
    coalesce(admittime_ts < intime_ts, false)              as is_admittime_before_arrival,
    coalesce(admittime_ts > outtime_ts, false)             as is_admittime_after_departure,
    case when acuity is null then 'NOT_RECORDED' else 'ESI_' || acuity end as acuity_key,
    coalesce(disposition, 'NOT_RECORDED')                  as disposition_key,
    coalesce(arrival_transport, 'NOT_RECORDED')            as arrival_mode_key
from joined
