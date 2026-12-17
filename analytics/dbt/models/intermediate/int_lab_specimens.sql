-- Grain: one row per lab specimen (specimen_id).
-- Attributes and quality counts only. Event timestamps come from the event model
-- (int_workflow_event_milestones) so TAT timing has a single source of truth.
with results as (
    select * from {{ ref('stg_mimic_hosp__labevents') }}
),

items as (
    select * from {{ ref('stg_mimic_hosp__d_labitems') }}
),

category_rules as (
    select * from {{ ref('seed_lab_category_rules') }}
),

specimens as (
    select
        results.specimen_id,
        min(results.subject_id)                            as subject_id,
        count(distinct results.subject_id)                 as n_distinct_subjects,
        min(results.hadm_id)                               as hadm_id,
        min(results.priority)                              as lab_priority,
        count(distinct results.priority)                   as n_distinct_priorities,
        min(items.category)                                as lab_category,
        count(distinct items.category)                     as n_distinct_categories,
        min(items.fluid)                                   as lab_fluid,
        count(distinct items.fluid)                        as n_distinct_fluids,
        min(results.charttime_ts)                          as collection_ts,
        count(*)                                           as n_result_rows,
        count(*) filter (where results.is_storetime_missing)         as n_results_missing_storetime,
        count(*) filter (where not results.is_storetime_missing)     as n_results_with_storetime,
        count(*) filter (where results.is_duplicate_specimen_item)   as n_duplicate_specimen_item_rows
    from results
    left join items
        on results.itemid = items.itemid
    group by results.specimen_id
)

select
    specimens.*,
    category_rules.reason_code                             as scope_exclusion_reason,
    -- Partial-results rule (ADR-006): complete = every result row has storetime;
    -- partial = some do, some do not; none = no result row has storetime.
    case
        when specimens.n_results_missing_storetime = 0 then 'complete'
        when specimens.n_results_with_storetime = 0 then 'none'
        else 'partial'
    end                                                    as result_completeness_status,
    specimens.n_results_missing_storetime > 0
        and specimens.n_results_missing_storetime < specimens.n_result_rows
                                                           as has_partial_missing_storetime,
    coalesce(specimens.lab_priority, 'NOT_RECORDED')       as lab_priority_key,
    specimens.n_duplicate_specimen_item_rows > 0           as has_duplicate_specimen_item
from specimens
left join category_rules
    on specimens.lab_category = category_rules.lab_category
