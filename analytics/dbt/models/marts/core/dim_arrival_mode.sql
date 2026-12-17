-- Grain: one row per ED arrival transport value plus NOT_RECORDED.
select
    arrival_mode_key,
    display_label                                          as arrival_mode_label,
    arrival_mode_group,
    sort_order
from {{ ref('seed_arrival_modes') }}
