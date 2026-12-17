-- Grain: one row per patient (subject_id). Keeps the era fields needed for future
-- era comparisons (ADR-002). Gender and date of death are not staged (minimisation).
with source as (
    select * from {{ source('mimic_hosp', 'patients') }}
)

select
    cast(subject_id as bigint)                             as subject_id,
    cast(anchor_age as integer)                            as anchor_age,
    cast(anchor_year as integer)                           as anchor_year_shifted,
    {{ clean_text('anchor_year_group') }}                  as anchor_year_group,
    _source_dataset,
    _data_tier
from source
