-- Grain: one row per Pyxis source row.
-- Places each Pyxis charting time relative to its own ED stay, [intime, outtime]
-- (closed interval, same rule as lab attribution). Only 'within_stay' rows feed the
-- ED_PYXIS_MED_CHARTED milestone; rows charted before arrival or after departure are
-- kept and counted (quality flag pyxis_outside_stay_window), never silently dropped.
with pyxis as (
    select * from {{ ref('stg_mimic_ed__pyxis') }}
),

stays as (
    select stay_id, intime_ts, outtime_ts from {{ ref('stg_mimic_ed__edstays') }}
)

select
    pyxis.pyxis_row_key,
    pyxis.stay_id,
    pyxis.subject_id,
    pyxis.med_rn,
    pyxis.gsn_rn,
    pyxis.charttime_ts,
    case
        when stays.stay_id is null then 'no_matching_stay'
        when pyxis.charttime_ts is null then 'missing_charttime'
        when pyxis.charttime_ts < stays.intime_ts then 'before_arrival'
        when pyxis.charttime_ts > stays.outtime_ts then 'after_departure'
        else 'within_stay'
    end                                                    as stay_interval_status
from pyxis
left join stays
    on pyxis.stay_id = stays.stay_id
