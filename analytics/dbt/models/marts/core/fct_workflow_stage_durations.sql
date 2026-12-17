-- Grain: one row per pathway workflow x stage (workflow_type, workflow_id, stage_code).
-- Every workflow in a pathway's population gets one row per stage of the pathway.
-- Stage durations are the engine's TAT rows for the stage definitions; the path total
-- is the engine's row for the pathway's total definition. Nothing is recomputed.
--
-- is_complete_path: every stage AND the total are eligible. On complete paths the stage
-- minutes add up exactly to path_total_minutes (assert_stage_durations_sum_to_path_total),
-- so SUMS and MEANS of stages decompose the total additively over the SAME complete
-- paths. MEDIANS AND PERCENTILES DO NOT DECOMPOSE: the median of a total is not the sum
-- of stage medians. Bottleneck shares therefore use means (docs/metrics.md).
with stages as (
    select * from {{ ref('dim_workflow_stage') }}
),

members as (
    select * from {{ ref('int_workflow_populations') }}
),

evaluated as (
    select * from {{ ref('int_turnaround_times__evaluated') }}
),

stage_rows as (
    select
        stages.pathway_code,
        stages.stage_code,
        stages.stage_order,
        stages.tat_definition_code,
        stages.total_tat_definition_code,
        members.workflow_type,
        members.workflow_id
    from stages
    inner join members
        on stages.population_code = members.population_code
        and stages.workflow_type = members.workflow_type
),

joined as (
    select
        stage_rows.*,
        stage.subject_id,
        stage.tat_minutes                                  as stage_tat_minutes,
        stage.is_tat_eligible,
        stage.exclusion_reason,
        stage.acuity_key,
        stage.disposition_key,
        stage.arrival_mode_key,
        stage.lab_priority_key,
        stage.lab_category,
        stage.care_unit_key,
        total.tat_minutes                                  as total_tat_minutes,
        total.is_tat_eligible                              as is_total_eligible,
        total.start_ts                                     as path_start_ts
    from stage_rows
    left join evaluated as stage
        on stage_rows.workflow_type = stage.workflow_type
        and stage_rows.workflow_id = stage.workflow_id
        and stage_rows.tat_definition_code = stage.tat_definition_code
    left join evaluated as total
        on stage_rows.workflow_type = total.workflow_type
        and stage_rows.workflow_id = total.workflow_id
        and stage_rows.total_tat_definition_code = total.tat_definition_code
),

completeness as (
    select
        *,
        bool_and(coalesce(is_tat_eligible, false)) over (
            partition by pathway_code, workflow_type, workflow_id
        ) and coalesce(is_total_eligible, false)          as is_complete_path
    from joined
)

select
    {{ dbt_utils.generate_surrogate_key(['workflow_type', 'workflow_id', 'stage_code']) }}
                                                           as stage_duration_key,
    pathway_code,
    stage_code,
    stage_order,
    tat_definition_code,
    workflow_type,
    workflow_id,
    subject_id,
    case when is_tat_eligible then stage_tat_minutes end   as stage_minutes,
    coalesce(is_tat_eligible, false)                       as is_tat_eligible,
    exclusion_reason,
    total_tat_definition_code                              as path_total_tat_definition_code,
    case when is_total_eligible then total_tat_minutes end as path_total_minutes,
    is_complete_path,
    cast(extract(hour from path_start_ts) as integer)      as path_start_hour_of_day,
    acuity_key,
    disposition_key,
    arrival_mode_key,
    lab_priority_key,
    lab_category,
    care_unit_key,
    {{ data_tier() }}                                      as data_tier
from completeness
