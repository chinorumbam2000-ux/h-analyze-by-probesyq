-- Grain: one row per TAT definition x outcome (eligible, or excluded by one reason).
-- Accounts for every workflow: expected population (from the workflow registry)
-- = rows in the fact = eligible + excluded (by reason). Checked by
-- tests/marts/assert_tat_reconciliation_balances.sql.
with fact as (
    select * from {{ ref('fct_turnaround_times') }}
),

definitions as (
    select tat_definition_code, workflow_type
    from {{ ref('seed_tat_definitions') }}
    where is_active
),

expected as (
    select
        definitions.tat_definition_code,
        count(workflows.workflow_id)                       as expected_population_rows
    from definitions
    left join {{ ref('int_workflows') }} as workflows
        on definitions.workflow_type = workflows.workflow_type
    group by definitions.tat_definition_code
),

population as (
    select
        tat_definition_code,
        count(*)                                           as population_rows,
        count(*) filter (where is_tat_eligible)            as eligible_rows,
        count(*) filter (where not is_tat_eligible)        as excluded_rows
    from fact
    group by tat_definition_code
),

outcomes as (
    select
        tat_definition_code,
        case when is_tat_eligible then 'eligible' else 'excluded' end as outcome,
        exclusion_reason,
        count(*)                                           as row_count
    from fact
    group by all
)

select
    outcomes.tat_definition_code,
    outcomes.outcome,
    outcomes.exclusion_reason,
    outcomes.row_count,
    outcomes.row_count / population.population_rows       as share_of_population,
    population.population_rows,
    population.eligible_rows,
    population.excluded_rows,
    population.excluded_rows / population.population_rows as exclusion_rate,
    expected.expected_population_rows,
    {{ data_tier() }}                                      as data_tier
from outcomes
inner join population
    on outcomes.tat_definition_code = population.tat_definition_code
left join expected
    on outcomes.tat_definition_code = expected.tat_definition_code
