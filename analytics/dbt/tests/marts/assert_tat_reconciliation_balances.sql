-- Row reconciliation (error), for every active TAT definition:
--   workflows of the type = in-population rows + out-of-population rows
--   in-population rows (int_workflow_populations) = fact rows = eligible + excluded
--   = the sum of rows over outcomes,
-- and the number of workflows of each type equals an independent count from staging.
with recon as (
    select distinct
        tat_definition_code, population_rows, eligible_rows, excluded_rows,
        expected_population_rows, workflow_type_rows, out_of_population_rows
    from {{ ref('ops_tat_reconciliation') }}
),

reason_totals as (
    select tat_definition_code, sum(row_count) as summed_rows
    from {{ ref('ops_tat_reconciliation') }}
    group by tat_definition_code
),

staging_counts as (
    select 'ED_VISIT' as workflow_type, count(distinct stay_id) as staged_workflows
    from {{ ref('stg_mimic_ed__edstays') }}
    union all
    select 'LAB_SPECIMEN', count(distinct specimen_id)
    from {{ ref('stg_mimic_hosp__labevents') }}
    union all
    select 'LAB_RESULT', count(distinct labevent_id)
    from {{ ref('stg_mimic_hosp__labevents') }}
),

active as (
    select tat_definition_code, workflow_type
    from {{ ref('seed_tat_definitions') }}
    where is_active
)

select
    active.tat_definition_code,
    recon.population_rows,
    recon.eligible_rows,
    recon.excluded_rows,
    recon.expected_population_rows,
    recon.workflow_type_rows,
    recon.out_of_population_rows,
    reason_totals.summed_rows,
    staging_counts.staged_workflows
from active
left join recon using (tat_definition_code)
left join reason_totals using (tat_definition_code)
left join staging_counts using (workflow_type)
where recon.population_rows is null
   or recon.population_rows <> recon.expected_population_rows
   or recon.population_rows <> recon.eligible_rows + recon.excluded_rows
   or recon.population_rows <> reason_totals.summed_rows
   or recon.workflow_type_rows <> recon.expected_population_rows + recon.out_of_population_rows
   or recon.out_of_population_rows < 0
   or recon.workflow_type_rows <> staging_counts.staged_workflows
