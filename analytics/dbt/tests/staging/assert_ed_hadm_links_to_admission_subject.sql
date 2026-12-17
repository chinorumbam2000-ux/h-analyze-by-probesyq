-- Phase 1 test: an ED stay's hadm_id must belong to an admission of the SAME patient
-- (the relationships test on hadm_id checks existence only). Demo baseline: 172/172 ok.
select stays.stay_id, stays.subject_id, adm.subject_id as admission_subject_id
from {{ ref('stg_mimic_ed__edstays') }} as stays
inner join {{ ref('stg_mimic_hosp__admissions') }} as adm
    on stays.hadm_id = adm.hadm_id
where stays.subject_id <> adm.subject_id
