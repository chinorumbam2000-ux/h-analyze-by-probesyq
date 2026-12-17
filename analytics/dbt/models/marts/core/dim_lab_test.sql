-- Grain: one row per lab item (itemid) from d_labitems.
-- is_point_of_care_like marks categories excluded from central-lab TAT
-- (seed_lab_category_rules); results for them are reported separately, never mixed in.
with items as (
    select * from {{ ref('stg_mimic_hosp__d_labitems') }}
),

rules as (
    select * from {{ ref('seed_lab_category_rules') }}
)

select
    items.itemid,
    items.label                                            as lab_test_label,
    items.fluid                                            as lab_fluid,
    items.category                                         as lab_category,
    rules.reason_code is not null                          as is_point_of_care_like,
    rules.reason_code                                      as scope_exclusion_reason
from items
left join rules
    on items.category = rules.lab_category
