-- Grain: one row per lab result (labevent_id). Result values, reference ranges,
-- ordering provider and free-text comments are not staged in Phase 2: TAT needs only
-- identifiers, timestamps, priority and the abnormal flag (minimisation).
--
-- Timestamp semantics (MIMIC-IV docs, ADR-003):
--   charttime -> "usually the time at which the specimen was acquired"
--   storetime -> "the time at which the measurement was made available in the
--                laboratory system"  (NOT receipt, analysis or verification)
with source as (
    select * from {{ source('mimic_hosp', 'labevents') }}
),

typed as (
    select
        cast(labevent_id as bigint)                        as labevent_id,
        cast(subject_id as bigint)                         as subject_id,
        cast({{ clean_text('hadm_id') }} as bigint)        as hadm_id,
        cast(specimen_id as bigint)                        as specimen_id,
        cast(itemid as bigint)                             as itemid,
        cast(charttime as timestamp)                       as charttime_ts,
        cast({{ clean_text('storetime') }} as timestamp)   as storetime_ts,
        {{ clean_text('priority') }}                       as priority,
        {{ clean_text('flag') }}                           as abnormal_flag,
        _source_dataset,
        _data_tier
    from source
)

select
    *,
    -- quality flags (rows are kept; flags feed tests, reconciliation and the fact)
    storetime_ts is null                                   as is_storetime_missing,
    coalesce(storetime_ts < charttime_ts, false)           as is_storetime_before_charttime,
    coalesce(storetime_ts = charttime_ts, false)           as is_zero_minute_result,
    count(*) over (partition by specimen_id, itemid) > 1   as is_duplicate_specimen_item
from typed
