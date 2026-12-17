-- Grain: one row per lab result row (labevent_id); every staged result appears.
-- Supports per-test (itemid) turnaround: which tests take longest to become available.
-- No result values, units, reference ranges, abnormal flags or comments are carried:
-- an operational TAT model does not need clinical values (minimisation).
with results as (
    select * from {{ ref('int_workflows') }}
    where workflow_type = 'LAB_RESULT'
),

collection as (
    select labevent_id, charttime_ts, storetime_ts is not null as has_result_available_time
    from {{ ref('stg_mimic_hosp__labevents') }}
),

tat as (
    {{ tat_pivot('LAB_RESULT') }}
)

select
    results.workflow_id                                    as labevent_id,
    results.specimen_id,
    results.subject_id,
    results.itemid,
    results.lab_priority_key,
    results.lab_category,
    results.scope_exclusion_reason,
    collection.has_result_available_time,
    results.has_duplicate_specimen_item                    as is_duplicate_specimen_item,
    results.ed_stay_id,
    results.ed_attribution_status,
    results.care_unit_key,
    results.care_unit_attribution_status,
    cast(extract(hour from collection.charttime_ts) as integer) as collection_hour_of_day,

    {%- for code, prefix in tat_fact_columns()['LAB_RESULT'] %}
    tat.{{ prefix }}_minutes,
    coalesce(tat.{{ prefix }}_outcome, 'not_in_population') as {{ prefix }}_outcome,
    tat.{{ prefix }}_exclusion_reason,
    {%- endfor %}

    {{ data_tier() }}                                      as data_tier
from results
inner join collection
    on results.workflow_id = collection.labevent_id
left join tat
    on results.workflow_id = tat.workflow_id
