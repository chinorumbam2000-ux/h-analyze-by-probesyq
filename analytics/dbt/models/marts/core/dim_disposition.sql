-- Grain: one row per ED disposition value plus NOT_RECORDED.
select
    disposition_key,
    display_label                                          as disposition_label,
    disposition_group,
    sort_order
from {{ ref('seed_dispositions') }}
