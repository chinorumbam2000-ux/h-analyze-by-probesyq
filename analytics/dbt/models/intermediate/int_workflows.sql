-- Grain: one row per workflow instance (workflow_type x workflow_id).
-- The registry of workflows that TAT populations are drawn from, with the segment
-- attributes each workflow type supports. This is the denominator for reconciliation.
with ed_stays as (
    select * from {{ ref('int_ed_stays__enriched') }}
),

lab_specimens as (
    select * from {{ ref('int_lab_specimens') }}
),

lab_attribution as (
    select * from {{ ref('int_lab_specimens__ed_attributed') }}
)

select
    'ED_VISIT'                                             as workflow_type,
    stay_id                                                as workflow_id,
    subject_id,
    cast(null as varchar)                                  as scope_exclusion_reason,
    acuity,
    disposition,
    arrival_transport,
    cast(null as varchar)                                  as lab_priority,
    cast(null as varchar)                                  as lab_category,
    cast(null as varchar)                                  as lab_fluid,
    stay_id                                                as ed_stay_id,
    cast(null as varchar)                                  as ed_attribution_status,
    false                                                  as has_partial_missing_storetime,
    false                                                  as has_duplicate_specimen_item
from ed_stays

union all

select
    'LAB_SPECIMEN'                                         as workflow_type,
    lab_specimens.specimen_id                              as workflow_id,
    lab_specimens.subject_id,
    lab_specimens.scope_exclusion_reason,
    cast(null as integer)                                  as acuity,
    cast(null as varchar)                                  as disposition,
    cast(null as varchar)                                  as arrival_transport,
    lab_specimens.lab_priority,
    lab_specimens.lab_category,
    lab_specimens.lab_fluid,
    lab_attribution.ed_stay_id,
    lab_attribution.ed_attribution_status,
    lab_specimens.has_partial_missing_storetime,
    lab_specimens.has_duplicate_specimen_item
from lab_specimens
inner join lab_attribution
    on lab_specimens.specimen_id = lab_attribution.specimen_id
