{#- Which TAT definitions each entity fact exposes as columns, and under which prefix.
    The values themselves always come from int_turnaround_times__evaluated (the single
    interval engine, ADR-006): facts pivot the engine's rows, they never recompute a
    duration. assert_fact_tat_columns_match_engine checks every active definition is
    exposed here and that every pivoted value equals the engine's value. -#}
{% macro tat_fact_columns() -%}
    {{ return({
        'ED_VISIT': [
            ('ED_ARRIVAL_TO_DEPARTURE', 'ed_los'),
            ('ED_ARRIVAL_TO_ADMISSION', 'arrival_to_admission'),
            ('ED_ADMISSION_TO_DEPARTURE', 'admission_to_departure'),
            ('ED_ARRIVAL_TO_FIRST_LAB_COLLECTION', 'arrival_to_first_lab'),
            ('ED_ARRIVAL_TO_FIRST_PYXIS_MED_CHART', 'arrival_to_first_pyxis_chart'),
        ],
        'LAB_SPECIMEN': [
            ('LAB_COLLECT_TO_FIRST_RESULT', 'collect_to_first_result'),
            ('LAB_COLLECT_TO_LAST_RESULT', 'collect_to_last_result'),
            ('LAB_FIRST_TO_LAST_RESULT', 'first_to_last_result'),
        ],
        'LAB_RESULT': [
            ('LAB_RESULT_COLLECT_TO_AVAILABLE', 'collect_to_available'),
        ],
    }) }}
{%- endmacro %}

{#- Pivot of one workflow type's engine rows to one row per workflow_id. For each
    definition: <prefix>_minutes (ELIGIBLE rows only, else NULL), <prefix>_outcome
    (eligible | excluded | not_in_population) and <prefix>_exclusion_reason. -#}
{% macro tat_pivot(workflow_type) -%}
    select
        workflow_id,
        {%- for code, prefix in tat_fact_columns()[workflow_type] %}
        max(case when tat_definition_code = '{{ code }}' and is_tat_eligible
                 then tat_minutes end)                     as {{ prefix }}_minutes,
        coalesce(max(case when tat_definition_code = '{{ code }}'
                          then case when is_tat_eligible then 'eligible' else 'excluded' end
                     end), 'not_in_population')            as {{ prefix }}_outcome,
        max(case when tat_definition_code = '{{ code }}'
                 then exclusion_reason end)                as {{ prefix }}_exclusion_reason
        {%- if not loop.last %},{% endif %}
        {%- endfor %}
    from {{ ref('int_turnaround_times__evaluated') }}
    where workflow_type = '{{ workflow_type }}'
    group by workflow_id
{%- endmacro %}
