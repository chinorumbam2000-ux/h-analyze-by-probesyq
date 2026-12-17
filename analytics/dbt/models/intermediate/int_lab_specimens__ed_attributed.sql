-- Grain: one row per lab specimen.
-- Attributes a specimen to an ED stay when its collection time falls inside the stay
-- window [intime, outtime] of the same patient. Lab rows for ED patients usually lack
-- hadm_id (83.6% in the demo), so the time window, not hadm_id, is the link (Phase 1).
-- More than one matching stay -> 'ambiguous_stay_match' and NO stay is assigned.
with specimens as (
    select specimen_id, subject_id, collection_ts from {{ ref('int_lab_specimens') }}
),

stays as (
    select stay_id, subject_id, intime_ts, outtime_ts from {{ ref('stg_mimic_ed__edstays') }}
),

matches as (
    select
        specimens.specimen_id,
        count(stays.stay_id)                               as n_matching_ed_stays,
        min(stays.stay_id)                                 as first_matching_stay_id
    from specimens
    left join stays
        on specimens.subject_id = stays.subject_id
        and specimens.collection_ts >= stays.intime_ts
        and specimens.collection_ts <= stays.outtime_ts
    group by specimens.specimen_id
)

select
    specimen_id,
    n_matching_ed_stays,
    case when n_matching_ed_stays = 1 then first_matching_stay_id end as ed_stay_id,
    case
        when n_matching_ed_stays = 0 then 'no_matching_ed_stay'
        when n_matching_ed_stays = 1 then 'attributed'
        else 'ambiguous_stay_match'
    end                                                    as ed_attribution_status
from matches
