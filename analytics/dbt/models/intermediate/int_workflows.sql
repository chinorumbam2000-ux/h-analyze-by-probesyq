-- Grain: one row per workflow instance (workflow_type x workflow_id).
-- The registry of workflow instances, with the governed dimension keys and quality
-- attributes each type supports. TAT populations are drawn from it
-- (int_workflow_populations) and it is the denominator for reconciliation.
with ed_stays as (
    select * from {{ ref('int_ed_stays__enriched') }}
),

lab_specimens as (
    select * from {{ ref('int_lab_specimens') }}
),

lab_attribution as (
    select * from {{ ref('int_lab_specimens__ed_attributed') }}
),

care_units as (
    select
        *,
        case care_unit_attribution_status
            when 'attributed' then coalesce(md5(care_unit_name), 'UNNAMED')
            when 'ambiguous_care_unit_match' then 'AMBIGUOUS'
            else 'UNATTRIBUTED'
        end                                                as care_unit_key
    from {{ ref('int_lab_specimens__care_unit') }}
),

lab_results as (
    select * from {{ ref('stg_mimic_hosp__labevents') }}
),

specimen_context as (
    select
        lab_specimens.*,
        lab_attribution.ed_stay_id,
        lab_attribution.ed_attribution_status,
        care_units.care_unit_key,
        care_units.care_unit_attribution_status
    from lab_specimens
    inner join lab_attribution
        on lab_specimens.specimen_id = lab_attribution.specimen_id
    inner join care_units
        on lab_specimens.specimen_id = care_units.specimen_id
)

select
    'ED_VISIT'                                             as workflow_type,
    stay_id                                                as workflow_id,
    subject_id,
    cast(null as varchar)                                  as scope_exclusion_reason,
    acuity,
    acuity_key,
    disposition,
    disposition_key,
    arrival_transport,
    arrival_mode_key,
    cast(null as varchar)                                  as lab_priority,
    cast(null as varchar)                                  as lab_priority_key,
    cast(null as varchar)                                  as lab_category,
    cast(null as varchar)                                  as lab_fluid,
    cast(null as bigint)                                   as specimen_id,
    cast(null as bigint)                                   as itemid,
    stay_id                                                as ed_stay_id,
    cast(null as varchar)                                  as ed_attribution_status,
    cast(null as varchar)                                  as care_unit_key,
    cast(null as varchar)                                  as care_unit_attribution_status,
    cast(null as varchar)                                  as result_completeness_status,
    false                                                  as has_partial_missing_storetime,
    false                                                  as has_duplicate_specimen_item,
    is_hadm_disposition_mismatch
from ed_stays

union all

select
    'LAB_SPECIMEN',
    specimen_id,
    subject_id,
    scope_exclusion_reason,
    null, null, null, null, null, null,
    lab_priority,
    lab_priority_key,
    lab_category,
    lab_fluid,
    specimen_id,
    cast(null as bigint),
    ed_stay_id,
    ed_attribution_status,
    care_unit_key,
    care_unit_attribution_status,
    result_completeness_status,
    has_partial_missing_storetime,
    has_duplicate_specimen_item,
    false
from specimen_context

union all

-- One result row. Category, scope rule and locations come from its specimen
-- (a specimen has one category: assert_specimen_single_category_fluid_subject);
-- priority comes from the row itself.
select
    'LAB_RESULT',
    lab_results.labevent_id,
    lab_results.subject_id,
    specimen_context.scope_exclusion_reason,
    null, null, null, null, null, null,
    lab_results.priority,
    coalesce(lab_results.priority, 'NOT_RECORDED'),
    specimen_context.lab_category,
    specimen_context.lab_fluid,
    lab_results.specimen_id,
    lab_results.itemid,
    specimen_context.ed_stay_id,
    specimen_context.ed_attribution_status,
    specimen_context.care_unit_key,
    specimen_context.care_unit_attribution_status,
    case when lab_results.is_storetime_missing then 'none' else 'complete' end,
    false,
    lab_results.is_duplicate_specimen_item,
    false
from lab_results
inner join specimen_context
    on lab_results.specimen_id = specimen_context.specimen_id
