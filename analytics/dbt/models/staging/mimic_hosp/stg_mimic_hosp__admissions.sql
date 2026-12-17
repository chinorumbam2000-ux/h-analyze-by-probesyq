-- Grain: one row per hospital admission (hadm_id). Social/insurance fields are not staged.
with source as (
    select * from {{ source('mimic_hosp', 'admissions') }}
),

typed as (
    select
        cast(hadm_id as bigint)                            as hadm_id,
        cast(subject_id as bigint)                         as subject_id,
        cast(admittime as timestamp)                       as admittime_ts,
        cast(dischtime as timestamp)                       as dischtime_ts,
        cast({{ clean_text('edregtime') }} as timestamp)   as edregtime_ts,
        cast({{ clean_text('edouttime') }} as timestamp)   as edouttime_ts,
        {{ clean_text('admission_type') }}                 as admission_type,
        {{ clean_text('admission_location') }}             as admission_location,
        {{ clean_text('discharge_location') }}             as discharge_location,
        _source_dataset,
        _data_tier
    from source
)

select
    *,
    coalesce(dischtime_ts < admittime_ts, false)           as is_dischtime_before_admittime
from typed
