-- Grain: one row per TAT definition x outcome (eligible, or excluded by one reason).
-- Accounts for every workflow of the definition's workflow type:
--   workflow_type_rows = in-population rows + out_of_population_rows
--   in-population rows (int_workflow_populations) = fact rows = eligible + excluded
-- Checked by tests/marts/assert_tat_reconciliation_balances.sql.
with fact as (
    select * from {{ ref('fct_turnaround_times') }}
),

definitions as (
    select tat_definition_code, workflow_type, population_code
    from {{ ref('seed_tat_definitions') }}
    where is_active
),

registry as (
    select workflow_type, count(*) as workflow_type_rows
    from {{ ref('int_workflows') }}
    group by workflow_type
),

members as (
    select population_code, workflow_type, count(*) as expected_population_rows
    from {{ ref('int_workflow_populations') }}
    group by population_code, workflow_type
),

expected as (
    select
        definitions.tat_definition_code,
        definitions.population_code,
        coalesce(registry.workflow_type_rows, 0)          as workflow_type_rows,
        coalesce(members.expected_population_rows, 0)     as expected_population_rows
    from definitions
    left join registry
        on definitions.workflow_type = registry.workflow_type
    left join members
        on definitions.population_code = members.population_code
        and definitions.workflow_type = members.workflow_type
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
    expected.population_code,
    outcomes.outcome,
    outcomes.exclusion_reason,
    outcomes.row_count,
    outcomes.row_count / population.population_rows       as share_of_population,
    population.population_rows,
    population.eligible_rows,
    population.excluded_rows,
    population.excluded_rows / population.population_rows as exclusion_rate,
    expected.expected_population_rows,
    expected.workflow_type_rows,
    expected.workflow_type_rows - expected.expected_population_rows as out_of_population_rows,
    {{ data_tier() }}                                      as data_tier
from outcomes
inner join population
    on outcomes.tat_definition_code = population.tat_definition_code
left join expected
    on outcomes.tat_definition_code = expected.tat_definition_code
