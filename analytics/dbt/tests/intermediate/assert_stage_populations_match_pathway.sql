-- Error (config consistency): every stage definition and the pathway total are evaluated
-- for every workflow of the pathway population, so stage rows are never silently
-- missing. A stage's population must equal the pathway's; the total's population must
-- contain it.
with stages as (
    select * from {{ ref('dim_workflow_stage') }}
),

members as (
    select * from {{ ref('int_workflow_populations') }}
),

evaluated as (
    select workflow_type, workflow_id, tat_definition_code
    from {{ ref('int_turnaround_times__evaluated') }}
),

required as (
    select stages.pathway_code, members.workflow_type, members.workflow_id,
           stages.tat_definition_code
    from stages
    inner join members
        on stages.population_code = members.population_code
        and stages.workflow_type = members.workflow_type
    union
    select stages.pathway_code, members.workflow_type, members.workflow_id,
           stages.total_tat_definition_code
    from stages
    inner join members
        on stages.population_code = members.population_code
        and stages.workflow_type = members.workflow_type
)

select required.*
from required
left join evaluated
    on required.workflow_type = evaluated.workflow_type
    and required.workflow_id = evaluated.workflow_id
    and required.tat_definition_code = evaluated.tat_definition_code
where evaluated.tat_definition_code is null
