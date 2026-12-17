-- Error: one authoritative definition drives every TAT. Each entity fact's pivoted
-- <prefix>_minutes equals the engine's eligible tat_minutes (and is NULL otherwise), and
-- every active definition is exposed by exactly one entity fact (macro tat_fact_columns).
{% set mapping = tat_fact_columns() %}
{% set fact_for = {'ED_VISIT': ('fct_ed_visits', 'stay_id'),
                   'LAB_SPECIMEN': ('fct_lab_specimens', 'specimen_id'),
                   'LAB_RESULT': ('fct_lab_results', 'labevent_id')} %}
with mapped as (
    {% for wf, cols in mapping.items() %}{% for code, prefix in cols %}
    select '{{ code }}' as tat_definition_code, '{{ wf }}' as workflow_type
    {% if not loop.last %}union all{% endif %}{% endfor %}
    {% if not loop.last %}union all{% endif %}{% endfor %}
),

unmapped as (
    select d.tat_definition_code, 'active definition not exposed by an entity fact' as problem,
           cast(null as bigint) as workflow_id
    from {{ ref('seed_tat_definitions') }} as d
    left join mapped as m
        on d.tat_definition_code = m.tat_definition_code
        and d.workflow_type = m.workflow_type
    where d.is_active and m.tat_definition_code is null
),

mismatches as (
    {% for wf, cols in mapping.items() %}{% set fact, key = fact_for[wf] %}{% for code, prefix in cols %}
    select '{{ code }}', 'pivoted value differs from engine', f.{{ key }}
    from {{ ref(fact) }} as f
    left join {{ ref('fct_turnaround_times') }} as t
        on t.workflow_type = '{{ wf }}'
        and t.workflow_id = f.{{ key }}
        and t.tat_definition_code = '{{ code }}'
    where (t.is_tat_eligible and f.{{ prefix }}_minutes is distinct from t.tat_minutes)
       or (coalesce(t.is_tat_eligible, false) = false and f.{{ prefix }}_minutes is not null)
       or (f.{{ prefix }}_outcome = 'not_in_population') <> (t.tat_key is null)
    {% if not loop.last %}union all{% endif %}{% endfor %}
    {% if not loop.last %}union all{% endif %}{% endfor %}
)

select * from unmapped
union all
select * from mismatches
