-- Error: the funnel adds up. staged = source (no loss), workflow instances = out of
-- population + in population, in population = excluded + eligible.
with f as (
    select
        tat_definition_code,
        max(row_count) filter (where step_code = 'source_rows')        as source_rows,
        max(row_count) filter (where step_code = 'staged_rows')        as staged_rows,
        max(row_count) filter (where step_code = 'workflow_instances') as workflow_instances,
        max(row_count) filter (where step_code = 'out_of_population')  as out_of_population,
        max(row_count) filter (where step_code = 'in_population')      as in_population,
        max(row_count) filter (where step_code = 'excluded')           as excluded,
        max(row_count) filter (where step_code = 'eligible')           as eligible
    from {{ ref('ops_tat_population_funnel') }}
    group by tat_definition_code
)

select *
from f
where staged_rows <> source_rows
   or workflow_instances <> out_of_population + in_population
   or in_population <> excluded + eligible
   or out_of_population < 0
