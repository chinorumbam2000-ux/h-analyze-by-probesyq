-- Grain: one row per TAT definition x funnel step.
-- The full trace from source file to metric for each definition:
--   1 source_rows        raw rows of the base source table      (unit: source rows)
--   2 staged_rows        rows in the staging model              (unit: source rows)
--   3 workflow_instances workflows of the definition's type     (unit: workflows)
--   4 out_of_population  workflows not in the population        (unit: workflows)
--   5 in_population      workflows evaluated for the definition (unit: workflows)
--   6 excluded           in-population rows with an exclusion   (unit: workflows)
--   7 eligible           rows used for the metric               (unit: workflows)
-- Step 3 = 4 + 5 and 5 = 6 + 7. Lab steps 1-2 count result rows and step 3 specimens
-- (or results for LAB_RESULT). Per-reason detail is in ops_tat_reconciliation.
with definitions as (
    select tat_definition_code, workflow_type, population_code
    from {{ ref('seed_tat_definitions') }}
    where is_active
),

base_counts as (
    select 'ED_VISIT' as workflow_type,
        (select count(*) from {{ source('mimic_ed', 'edstays') }})     as source_rows,
        (select count(*) from {{ ref('stg_mimic_ed__edstays') }})       as staged_rows,
        'mimic_ed.edstays'                                              as base_source_table
    union all
    select 'LAB_SPECIMEN',
        (select count(*) from {{ source('mimic_hosp', 'labevents') }}),
        (select count(*) from {{ ref('stg_mimic_hosp__labevents') }}),
        'mimic_hosp.labevents'
    union all
    select 'LAB_RESULT',
        (select count(*) from {{ source('mimic_hosp', 'labevents') }}),
        (select count(*) from {{ ref('stg_mimic_hosp__labevents') }}),
        'mimic_hosp.labevents'
),

registry as (
    select workflow_type, count(*) as workflow_instances
    from {{ ref('int_workflows') }}
    group by workflow_type
),

members as (
    select population_code, workflow_type, count(*) as in_population
    from {{ ref('int_workflow_populations') }}
    group by population_code, workflow_type
),

outcomes as (
    select
        tat_definition_code,
        count(*) filter (where is_tat_eligible)            as eligible,
        count(*) filter (where not is_tat_eligible)        as excluded
    from {{ ref('fct_turnaround_times') }}
    group by tat_definition_code
),

wide as (
    select
        definitions.tat_definition_code,
        definitions.workflow_type,
        definitions.population_code,
        base_counts.base_source_table,
        base_counts.source_rows,
        base_counts.staged_rows,
        coalesce(registry.workflow_instances, 0)           as workflow_instances,
        coalesce(registry.workflow_instances, 0)
            - coalesce(members.in_population, 0)           as out_of_population,
        coalesce(members.in_population, 0)                 as in_population,
        coalesce(outcomes.excluded, 0)                     as excluded,
        coalesce(outcomes.eligible, 0)                     as eligible
    from definitions
    inner join base_counts
        on definitions.workflow_type = base_counts.workflow_type
    left join registry
        on definitions.workflow_type = registry.workflow_type
    left join members
        on definitions.population_code = members.population_code
        and definitions.workflow_type = members.workflow_type
    left join outcomes
        on definitions.tat_definition_code = outcomes.tat_definition_code
),

steps as (
    unpivot wide
    on source_rows, staged_rows, workflow_instances, out_of_population, in_population,
       excluded, eligible
    into name step_code value row_count
)

select
    tat_definition_code,
    workflow_type,
    population_code,
    base_source_table,
    case step_code
        when 'source_rows' then 1 when 'staged_rows' then 2 when 'workflow_instances' then 3
        when 'out_of_population' then 4 when 'in_population' then 5 when 'excluded' then 6
        when 'eligible' then 7
    end                                                    as step_order,
    step_code,
    case when step_code in ('source_rows', 'staged_rows') then 'source rows'
         else 'workflows' end                              as step_unit,
    cast(row_count as bigint)                              as row_count,
    {{ data_tier() }}                                      as data_tier
from steps
