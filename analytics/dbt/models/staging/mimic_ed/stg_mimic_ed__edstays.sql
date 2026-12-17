-- Grain: one row per ED stay (stay_id). Source-aligned; typed; no business logic.
-- Demographic columns (gender, race) are intentionally not staged: not needed for
-- operational TAT in Phase 2 (data minimisation).
with source as (
    select * from {{ source('mimic_ed', 'edstays') }}
),

typed as (
    select
        cast(stay_id as bigint)                            as stay_id,
        cast(subject_id as bigint)                         as subject_id,
        cast({{ clean_text('hadm_id') }} as bigint)        as hadm_id,
        cast(intime as timestamp)                          as intime_ts,
        cast(outtime as timestamp)                         as outtime_ts,
        {{ clean_text('arrival_transport') }}              as arrival_transport,
        {{ clean_text('disposition') }}                    as disposition,
        _source_dataset,
        _data_tier
    from source
)

select
    *,
    hadm_id is not null                                    as has_hadm_id,
    -- quality flag (kept, never dropped): chronology violation in the source row
    coalesce(outtime_ts < intime_ts, false)                as is_outtime_before_intime
from typed
