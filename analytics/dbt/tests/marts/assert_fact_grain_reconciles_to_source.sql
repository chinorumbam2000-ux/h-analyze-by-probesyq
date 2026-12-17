-- Error: every staged entity reaches its fact (or entity-grain model) exactly once:
-- no silent drops, no fan-out.
with counts as (
    select 'fct_ed_visits' as model,
           (select count(*) from {{ ref('fct_ed_visits') }}) as model_rows,
           (select count(*) from {{ ref('stg_mimic_ed__edstays') }}) as expected_rows
    union all
    select 'fct_lab_specimens',
           (select count(*) from {{ ref('fct_lab_specimens') }}),
           (select count(distinct specimen_id) from {{ ref('stg_mimic_hosp__labevents') }})
    union all
    select 'fct_lab_results',
           (select count(*) from {{ ref('fct_lab_results') }}),
           (select count(*) from {{ ref('stg_mimic_hosp__labevents') }})
    union all
    select 'int_lab_specimens__care_unit',
           (select count(*) from {{ ref('int_lab_specimens__care_unit') }}),
           (select count(distinct specimen_id) from {{ ref('stg_mimic_hosp__labevents') }})
    union all
    select 'int_ed_pyxis__stay_window',
           (select count(*) from {{ ref('int_ed_pyxis__stay_window') }}),
           (select count(*) from {{ ref('stg_mimic_ed__pyxis') }})
)

select * from counts where model_rows <> expected_rows
