-- Error: on every complete path the stage durations add up EXACTLY to the path total
-- (to floating-point tolerance), and every stage of the pathway is present. This is what
-- makes sums and means of stages a valid additive decomposition. (It says nothing about
-- medians: medians of stages do not add up to the median of the total.)
with stages_per_pathway as (
    select pathway_code, count(*) as n_stages
    from {{ ref('dim_workflow_stage') }}
    group by pathway_code
),

paths as (
    select
        pathway_code,
        workflow_type,
        workflow_id,
        count(*)                                           as n_stage_rows,
        sum(stage_minutes)                                 as summed_stage_minutes,
        any_value(path_total_minutes)                      as path_total_minutes,
        bool_and(is_complete_path)                         as all_rows_complete,
        bool_or(is_complete_path)                          as any_row_complete
    from {{ ref('fct_workflow_stage_durations') }}
    group by pathway_code, workflow_type, workflow_id
)

select paths.*, stages_per_pathway.n_stages
from paths
inner join stages_per_pathway
    on paths.pathway_code = stages_per_pathway.pathway_code
where paths.n_stage_rows <> stages_per_pathway.n_stages
   or paths.all_rows_complete <> paths.any_row_complete
   or (paths.all_rows_complete
       and abs(paths.summed_stage_minutes - paths.path_total_minutes) > 1e-6)
