-- Error: every population used by an active definition (or a pathway) has members, and
-- every population member belongs to the population's workflow type. Catches a
-- population code added to the seed without a membership rule in
-- int_workflow_populations.
with used as (
    select population_code, workflow_type from {{ ref('seed_tat_definitions') }} where is_active
    union
    select population_code, workflow_type from {{ ref('seed_workflow_pathways') }}
),

members as (
    select population_code, workflow_type, count(*) as n_members
    from {{ ref('int_workflow_populations') }}
    group by population_code, workflow_type
)

select used.population_code, used.workflow_type, 'population has no members' as problem
from used
left join members
    on used.population_code = members.population_code
    and used.workflow_type = members.workflow_type
where members.n_members is null

union all

select members.population_code, members.workflow_type, 'member of wrong workflow type'
from members
inner join {{ ref('seed_tat_populations') }} as p
    on members.population_code = p.population_code
where members.workflow_type <> p.workflow_type
