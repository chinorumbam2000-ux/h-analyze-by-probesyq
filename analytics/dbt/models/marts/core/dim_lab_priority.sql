-- Grain: one row per lab priority (STAT, ROUTINE) plus NOT_RECORDED.
select
    lab_priority_key,
    source_value,
    display_label                                          as lab_priority_label,
    sort_order,
    description
from {{ ref('seed_lab_priorities') }}
