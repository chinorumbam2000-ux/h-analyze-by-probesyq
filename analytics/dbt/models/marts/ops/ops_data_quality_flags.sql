-- Grain: one row per reason code x scope (a TAT definition, workflow type or source
-- table). The single place a data-quality panel reads from: every exclusion reason,
-- attribution outcome and quality flag with its count AND its base, including zero
-- counts. Nothing here removes rows; it reports them (blueprint: do not hide DQ problems).
with fact as (
    select * from {{ ref('fct_turnaround_times') }}
),

reason_codes as (
    select * from {{ ref('seed_dq_reason_codes') }}
),

definition_scope as (
    select tat_definition_code, workflow_type
    from {{ ref('seed_tat_definitions') }}
    where is_active
),

exclusions as (
    -- every scope/data exclusion reason x every definition it applies to (0 included)
    select
        reason_codes.reason_code,
        'tat_definition'                                   as scope_type,
        definition_scope.tat_definition_code               as scope_code,
        (select count(*) from fact
         where fact.tat_definition_code = definition_scope.tat_definition_code
           and fact.exclusion_reason = reason_codes.reason_code) as flagged_rows,
        (select count(*) from fact
         where fact.tat_definition_code = definition_scope.tat_definition_code) as base_rows
    from reason_codes
    cross join definition_scope
    where reason_codes.reason_kind in ('scope_exclusion', 'data_exclusion')
      and (reason_codes.applies_to = 'ANY'
           or list_contains(string_split(reason_codes.applies_to, '|'),
                            definition_scope.workflow_type))
),

tat_flags as (
    select 'zero_duration', 'tat_definition', tat_definition_code,
           count(*) filter (where is_zero_duration_flagged),
           count(*) filter (where is_tat_eligible)
    from fact group by tat_definition_code
    union all
    select 'exceeds_review_threshold', 'tat_definition', tat_definition_code,
           count(*) filter (where exceeds_review_threshold),
           count(*) filter (where is_tat_eligible)
    from fact group by tat_definition_code
),

entity_flags as (
    select 'partial_results_missing_storetime', 'workflow_type', 'LAB_SPECIMEN',
           count(*) filter (where result_completeness_status = 'partial'), count(*)
    from {{ ref('int_lab_specimens') }}
    union all
    select 'duplicate_specimen_item', 'workflow_type', 'LAB_SPECIMEN',
           count(*) filter (where has_duplicate_specimen_item), count(*)
    from {{ ref('int_lab_specimens') }}
    union all
    select 'ambiguous_stay_match', 'workflow_type', 'LAB_SPECIMEN',
           count(*) filter (where ed_attribution_status = 'ambiguous_stay_match'), count(*)
    from {{ ref('int_lab_specimens__ed_attributed') }}
    union all
    select 'ambiguous_care_unit_match', 'workflow_type', 'LAB_SPECIMEN',
           count(*) filter (where care_unit_attribution_status = 'ambiguous_care_unit_match'),
           count(*)
    from {{ ref('int_lab_specimens__care_unit') }}
    union all
    select 'pyxis_outside_stay_window', 'source_table', 'mimic_ed.pyxis',
           count(*) filter (where stay_interval_status in ('before_arrival', 'after_departure')),
           count(*)
    from {{ ref('int_ed_pyxis__stay_window') }}
    union all
    select 'hadm_disposition_mismatch', 'workflow_type', 'ED_VISIT',
           count(*) filter (where is_hadm_disposition_mismatch),
           count(*) filter (where has_linked_admission)
    from {{ ref('int_ed_stays__enriched') }}
),

all_flags as (
    select * from exclusions
    union all
    select * from tat_flags
    union all
    select * from entity_flags
)

select
    all_flags.reason_code,
    reason_codes.reason_kind,
    all_flags.scope_type,
    all_flags.scope_code,
    cast(all_flags.flagged_rows as bigint)                 as flagged_rows,
    cast(all_flags.base_rows as bigint)                    as base_rows,
    case when all_flags.base_rows > 0
         then all_flags.flagged_rows / all_flags.base_rows end as flagged_rate,
    reason_codes.description,
    {{ data_tier() }}                                      as data_tier
from all_flags
inner join reason_codes
    on all_flags.reason_code = reason_codes.reason_code
