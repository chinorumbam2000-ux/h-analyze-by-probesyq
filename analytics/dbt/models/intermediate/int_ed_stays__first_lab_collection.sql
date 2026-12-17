-- Grain: one row per ED stay (every stay, including stays with no attributed lab).
-- Reusable "first lab in ED" model. A specimen belongs to a stay only when
-- int_lab_specimens__ed_attributed attributed it (collection time inside the stay's
-- [intime, outtime] window, same patient, exactly one matching stay). Ambiguous
-- specimens belong to no stay. Every lab category counts as a collection, including
-- point-of-care-like Blood Gas (collection happened either way).
-- Tie-break when two specimens share the earliest collection time: lowest specimen_id.
-- assert_first_lab_matches_milestone checks this equals the event-model milestone.
with stays as (
    select stay_id from {{ ref('stg_mimic_ed__edstays') }}
),

attributed as (
    select
        attribution.ed_stay_id                             as stay_id,
        specimens.specimen_id,
        specimens.collection_ts,
        specimens.lab_category,
        specimens.lab_priority
    from {{ ref('int_lab_specimens__ed_attributed') }} as attribution
    inner join {{ ref('int_lab_specimens') }} as specimens
        on attribution.specimen_id = specimens.specimen_id
    where attribution.ed_attribution_status = 'attributed'
),

ranked as (
    select
        *,
        row_number() over (partition by stay_id order by collection_ts, specimen_id) as rn,
        count(*) over (partition by stay_id)               as n_attributed_specimens
    from attributed
)

select
    stays.stay_id,
    coalesce(ranked.n_attributed_specimens, 0)             as n_attributed_specimens,
    ranked.specimen_id                                     as first_lab_specimen_id,
    ranked.collection_ts                                   as first_lab_collection_ts,
    ranked.lab_category                                    as first_lab_category,
    ranked.lab_priority                                    as first_lab_priority
from stays
left join ranked
    on stays.stay_id = ranked.stay_id
    and ranked.rn = 1
