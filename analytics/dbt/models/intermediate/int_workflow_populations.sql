-- Grain: one row per population_code x workflow (workflow_type, workflow_id).
-- Implements the membership rules in seed_tat_populations. A TAT definition is evaluated
-- for exactly the workflows listed under its population_code. Workflows outside a
-- population are not dropped silently: ops_tat_population_funnel and
-- ops_tat_reconciliation count them (out_of_population_rows).
-- assert_populations_are_implemented fails if a seed population has no rule here.
with stays as (
    select * from {{ ref('int_ed_stays__enriched') }}
),

first_lab as (
    select * from {{ ref('int_ed_stays__first_lab_collection') }}
),

pyxis_in_stay as (
    select distinct stay_id
    from {{ ref('int_ed_pyxis__stay_window') }}
    where stay_interval_status = 'within_stay'
),

workflows as (
    select workflow_type, workflow_id from {{ ref('int_workflows') }}
)

select 'ALL_ED_STAYS' as population_code, 'ED_VISIT' as workflow_type, stay_id as workflow_id
from stays

union all
select 'ED_STAYS_ADMITTED_WITH_LINKED_ADMISSION', 'ED_VISIT', stay_id
from stays
where is_in_admitted_population

union all
select 'ED_STAYS_WITH_ATTRIBUTED_LAB', 'ED_VISIT', stay_id
from first_lab
where n_attributed_specimens > 0

union all
select 'ED_STAYS_WITH_IN_WINDOW_PYXIS_CHART', 'ED_VISIT', stay_id
from pyxis_in_stay

union all
select 'ALL_LAB_SPECIMENS', 'LAB_SPECIMEN', workflow_id
from workflows
where workflow_type = 'LAB_SPECIMEN'

union all
select 'ALL_LAB_RESULTS', 'LAB_RESULT', workflow_id
from workflows
where workflow_type = 'LAB_RESULT'
