-- Grain: one row per Pyxis source row (stay_id, med_rn, gsn_rn).
-- Only identifiers and charttime are staged; medication name and GSN code are not
-- needed for a timing milestone (minimisation).
--
-- Timestamp semantics (MIMIC-IV-ED docs, ADR-003):
--   pyxis -> "medicine dispensations made via the Pyxis system"
--   charttime -> "the time at which the medication was charted, which is the closest
--                approximation to the time the medication was administered"
-- H-Analyze calls the event "Pyxis medication charting", never "administration".
with source as (
    select * from {{ source('mimic_ed', 'pyxis') }}
),

typed as (
    select
        cast(stay_id as bigint)                            as stay_id,
        cast(subject_id as bigint)                         as subject_id,
        cast({{ clean_text('charttime') }} as timestamp)   as charttime_ts,
        cast(med_rn as integer)                            as med_rn,
        cast({{ clean_text('gsn_rn') }} as integer)        as gsn_rn,
        _source_dataset,
        _data_tier
    from source
)

select
    {{ dbt_utils.generate_surrogate_key(['stay_id', 'med_rn', 'gsn_rn']) }} as pyxis_row_key,
    *,
    charttime_ts is null                                   as is_charttime_missing
from typed
