-- Grain: one row per ED stay (stay_id); every staged stay appears.
-- Visit attributes, linkage and quality flags, plus one column group per ED TAT
-- definition pivoted from the interval engine (macro tat_pivot): <prefix>_minutes is set
-- only for ELIGIBLE rows; <prefix>_outcome says eligible / excluded / not_in_population.
-- Use fct_turnaround_times for percentiles across definitions; this table is for
-- visit-level drill-through and visit counts by dimension.
with stays as (
    select * from {{ ref('int_ed_stays__enriched') }}
),

first_lab as (
    select * from {{ ref('int_ed_stays__first_lab_collection') }}
),

pyxis as (
    select
        stay_id,
        count(*)                                           as n_pyxis_rows,
        count(*) filter (where stay_interval_status = 'within_stay') as n_pyxis_rows_within_stay,
        count(*) filter (where stay_interval_status in ('before_arrival', 'after_departure'))
                                                           as n_pyxis_rows_outside_stay
    from {{ ref('int_ed_pyxis__stay_window') }}
    group by stay_id
),

tat as (
    {{ tat_pivot('ED_VISIT') }}
)

select
    stays.stay_id,
    stays.subject_id,
    stays.acuity_key,
    stays.disposition_key,
    stays.arrival_mode_key,
    cast(extract(hour from stays.intime_ts) as integer)    as arrival_hour_of_day,
    cast(extract(hour from stays.outtime_ts) as integer)   as departure_hour_of_day,
    stays.intime_ts                                        as arrival_ts_shifted,
    stays.outtime_ts                                       as departure_ts_shifted,

    stays.has_hadm_id,
    stays.has_linked_admission,
    stays.is_admitted_disposition,
    stays.is_in_admitted_population,
    stays.is_hadm_disposition_mismatch,
    stays.is_admittime_before_arrival,
    stays.is_admittime_after_departure,
    stays.is_outtime_before_intime,
    stays.is_acuity_missing,

    first_lab.n_attributed_specimens                       as n_attributed_lab_specimens,
    first_lab.first_lab_specimen_id,
    coalesce(pyxis.n_pyxis_rows, 0)                        as n_pyxis_rows,
    coalesce(pyxis.n_pyxis_rows_within_stay, 0)            as n_pyxis_rows_within_stay,
    coalesce(pyxis.n_pyxis_rows_outside_stay, 0)           as n_pyxis_rows_outside_stay,

    {%- for code, prefix in tat_fact_columns()['ED_VISIT'] %}
    tat.{{ prefix }}_minutes,
    coalesce(tat.{{ prefix }}_outcome, 'not_in_population') as {{ prefix }}_outcome,
    tat.{{ prefix }}_exclusion_reason,
    {%- endfor %}

    {{ data_tier() }}                                      as data_tier
from stays
left join first_lab
    on stays.stay_id = first_lab.stay_id
left join pyxis
    on stays.stay_id = pyxis.stay_id
left join tat
    on stays.stay_id = tat.workflow_id
