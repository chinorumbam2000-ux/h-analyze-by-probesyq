-- Error: a target attaches only to rows of its own definition and segment; every
-- eligible row of a definition that has an 'all' target gets a target; target_band is
-- consistent with the threshold; demo targets carry the 'demo_target' citation label.
with fact as (
    select * from {{ ref('fct_turnaround_times') }}
),

targets as (
    select * from {{ ref('seed_tat_targets') }}
)

select fact.tat_key, 'target from another definition or segment' as problem
from fact
inner join targets on fact.target_code = targets.target_code
where targets.tat_definition_code <> fact.tat_definition_code
   or (targets.segment_dimension = 'lab_priority' and targets.segment_value <> fact.lab_priority_key)
   or (targets.segment_dimension = 'acuity' and targets.segment_value <> fact.acuity_key)

union all
select fact.tat_key, 'eligible row missing its all-segment target'
from fact
inner join targets
    on fact.tat_definition_code = targets.tat_definition_code
    and targets.segment_dimension = 'all'
where fact.target_code is null

union all
select tat_key, 'band inconsistent with threshold'
from fact
where (target_band = 'outside_target') <> coalesce(not is_within_target, false)
   or (target_band is null) <> (is_within_target is null)

union all
select target_code, 'demo target not labelled as such'
from targets
where target_type = 'demo_target' and source_citation <> 'demo_target'
