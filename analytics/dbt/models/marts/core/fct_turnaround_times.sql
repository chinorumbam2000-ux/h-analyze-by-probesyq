-- Grain: one row per workflow instance x TAT definition (Phase 1 §12.6).
-- The single base table for TAT metrics. It holds detail rows only: medians and P90
-- are computed at query time from eligible rows at the requested grain and are never
-- stored here (docs/metrics.md). Calendar parts are deliberately absent (ADR-002):
-- only hour of day of the start event is exposed; start_ts/end_ts are shifted
-- per-patient timestamps kept for interval maths and drill-through, not for trends.
with evaluated as (
    select * from {{ ref('int_turnaround_times__evaluated') }}
)

select
    {{ dbt_utils.generate_surrogate_key(['workflow_type', 'workflow_id',
                                         'tat_definition_code']) }} as tat_key,
    tat_definition_code,
    workflow_type,
    workflow_id,
    subject_id,

    start_event,
    start_selection,
    start_ts                                               as start_ts_shifted,
    end_event,
    end_selection,
    end_ts                                                 as end_ts_shifted,
    tat_minutes,

    is_tat_eligible,
    exclusion_reason,
    exclusion_reasons_all,
    is_zero_duration,
    exceeds_review_threshold,
    review_threshold_minutes,

    extract(hour from start_ts)                            as start_hour_of_day,
    acuity,
    disposition,
    arrival_transport,
    lab_priority,
    lab_category,
    lab_fluid,
    ed_stay_id,
    ed_attribution_status,
    has_partial_missing_storetime,
    has_duplicate_specimen_item,

    {{ data_tier() }}                                      as data_tier
from evaluated
