-- Grain: one row per ED stay (stay_id). Only acuity is staged in Phase 2; triage vital
-- signs, pain score and free-text chief complaint are not needed for TAT (minimisation).
-- NOTE: triage has no timestamp in MIMIC-IV-ED, so no triage event exists (ADR-003).
with source as (
    select * from {{ source('mimic_ed', 'triage') }}
)

select
    cast(stay_id as bigint)                                as stay_id,
    cast(subject_id as bigint)                             as subject_id,
    cast(cast({{ clean_text('acuity') }} as double) as integer) as acuity,
    {{ clean_text('acuity') }} is null                     as is_acuity_missing,
    _source_dataset,
    _data_tier
from source
