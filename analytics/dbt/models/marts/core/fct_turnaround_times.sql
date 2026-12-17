-- Grain: one row per in-population workflow x active TAT definition (Phase 1 §12.6).
-- The single base table for TAT metrics, read straight from the interval engine
-- (int_turnaround_times__evaluated). It holds detail rows only: medians and P90 are
-- computed at query time from eligible rows at the requested grain and are never stored
-- (docs/metrics.md). Calendar parts are deliberately absent (ADR-002): only the hour of
-- day of the start event is exposed; *_ts_shifted are per-patient shifted timestamps for
-- interval maths and drill-through, never for dates or trends.
--
-- Targets (seed_tat_targets): the most specific matching segment wins over 'all'.
-- target_band: within_target (<= amber point), approaching_target (amber point to
-- threshold), outside_target (> threshold); NULL when not eligible or no target.
-- target_status: the same bands plus 'excluded' and 'no_target', never NULL. The band
-- rule is also applied to aggregate values by h_analyze.analytics.targets.target_status;
-- tests/test_analytics_engine.py checks the two agree row by row.
with evaluated as (
    select * from {{ ref('int_turnaround_times__evaluated') }}
),

targets as (
    select * from {{ ref('seed_tat_targets') }}
),

targeted as (
    select
        evaluated.*,
        targets.target_code,
        targets.threshold_minutes                          as target_threshold_minutes,
        targets.threshold_minutes * targets.amber_from_pct_of_threshold / 100.0
                                                           as target_amber_from_minutes,
        targets.target_type
    from evaluated
    left join targets
        on evaluated.tat_definition_code = targets.tat_definition_code
        and (
            targets.segment_dimension = 'all'
            or (targets.segment_dimension = 'lab_priority'
                and targets.segment_value = evaluated.lab_priority_key)
            or (targets.segment_dimension = 'acuity'
                and targets.segment_value = evaluated.acuity_key)
        )
    qualify row_number() over (
        partition by evaluated.workflow_type, evaluated.workflow_id,
                     evaluated.tat_definition_code
        order by case when targets.segment_dimension = 'all' then 1 else 0 end
    ) = 1
)

select
    {{ dbt_utils.generate_surrogate_key(['workflow_type', 'workflow_id',
                                         'tat_definition_code']) }} as tat_key,
    tat_definition_code,
    population_code,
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
    is_zero_duration_flagged,
    exceeds_review_threshold,
    review_threshold_minutes,

    cast(extract(hour from start_ts) as integer)           as start_hour_of_day,
    acuity_key,
    disposition_key,
    arrival_mode_key,
    lab_priority_key,
    lab_category,
    lab_fluid,
    itemid,
    specimen_id,
    ed_stay_id,
    ed_attribution_status,
    care_unit_key,
    care_unit_attribution_status,
    result_completeness_status,
    has_partial_missing_storetime,
    has_duplicate_specimen_item,
    is_hadm_disposition_mismatch,

    target_code,
    target_type,
    target_threshold_minutes,
    target_amber_from_minutes,
    case when is_tat_eligible and target_code is not null
         then tat_minutes <= target_threshold_minutes end  as is_within_target,
    case
        when not is_tat_eligible or target_code is null then null
        when tat_minutes <= target_amber_from_minutes then 'within_target'
        when tat_minutes <= target_threshold_minutes then 'approaching_target'
        else 'outside_target'
    end                                                    as target_band,
    -- Composition of the WHOLE population for part-to-whole visuals (one row = one
    -- category): excluded rows and rows of definitions without a target included.
    case
        when not is_tat_eligible then 'excluded'
        when target_code is null then 'no_target'
        when tat_minutes <= target_amber_from_minutes then 'within_target'
        when tat_minutes <= target_threshold_minutes then 'approaching_target'
        else 'outside_target'
    end                                                    as target_status,

    {{ data_tier() }}                                      as data_tier
from targeted
