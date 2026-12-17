-- Grain: one row per lab specimen (specimen_id); every specimen appears.
-- Specimen attributes, result completeness, ED and care-unit attribution, plus one
-- column group per specimen TAT definition pivoted from the interval engine.
-- Partial-results rule (ADR-006): first-result keeps partial specimens (flagged); last
-- result and result spread exclude them as incomplete_result_set.
with specimens as (
    select * from {{ ref('int_workflows') }}
    where workflow_type = 'LAB_SPECIMEN'
),

counts as (
    select * from {{ ref('int_lab_specimens') }}
),

tat as (
    {{ tat_pivot('LAB_SPECIMEN') }}
)

select
    specimens.specimen_id,
    specimens.subject_id,
    specimens.lab_priority_key,
    specimens.lab_category,
    specimens.lab_fluid,
    specimens.scope_exclusion_reason,
    counts.n_result_rows,
    counts.n_results_with_storetime,
    counts.n_results_missing_storetime,
    specimens.result_completeness_status,
    specimens.has_duplicate_specimen_item,
    specimens.ed_stay_id,
    specimens.ed_attribution_status,
    specimens.care_unit_key,
    specimens.care_unit_attribution_status,
    counts.collection_ts                                   as collection_ts_shifted,
    cast(extract(hour from counts.collection_ts) as integer) as collection_hour_of_day,

    {%- for code, prefix in tat_fact_columns()['LAB_SPECIMEN'] %}
    tat.{{ prefix }}_minutes,
    coalesce(tat.{{ prefix }}_outcome, 'not_in_population') as {{ prefix }}_outcome,
    tat.{{ prefix }}_exclusion_reason,
    {%- endfor %}

    {{ data_tier() }}                                      as data_tier
from specimens
inner join counts
    on specimens.specimen_id = counts.specimen_id
left join tat
    on specimens.specimen_id = tat.workflow_id
