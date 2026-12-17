-- Grain: one row per acuity level (ESI 1-5) plus NOT_RECORDED.
select
    acuity_key,
    acuity_level,
    display_label                                          as acuity_label,
    sort_order,
    description
from {{ ref('seed_acuity_levels') }}
