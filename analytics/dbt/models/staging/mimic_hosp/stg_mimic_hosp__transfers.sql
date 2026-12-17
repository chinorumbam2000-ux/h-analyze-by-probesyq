-- Grain: one row per transfer event (transfer_id). careunit is NULL on 'discharge'
-- rows by source design; that is flagged, not treated as an error.
with source as (
    select * from {{ source('mimic_hosp', 'transfers') }}
),

typed as (
    select
        cast(transfer_id as bigint)                        as transfer_id,
        cast(subject_id as bigint)                         as subject_id,
        cast({{ clean_text('hadm_id') }} as bigint)        as hadm_id,
        {{ clean_text('eventtype') }}                      as eventtype,
        {{ clean_text('careunit') }}                       as careunit,
        cast(intime as timestamp)                          as intime_ts,
        cast({{ clean_text('outtime') }} as timestamp)     as outtime_ts,
        _source_dataset,
        _data_tier
    from source
)

select
    *,
    eventtype = 'discharge'                                as is_discharge_event,
    coalesce(outtime_ts < intime_ts, false)                as is_outtime_before_intime
from typed
