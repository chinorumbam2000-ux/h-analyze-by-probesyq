-- Grain: one row per (source row x mapped source timestamp column) with a timestamp.
--
-- The shared event model. Each source exposes its candidate timestamp columns below;
-- seed_event_type_map decides which are active and what canonical event they become.
-- Source identity is preserved (source_table, source_column, source_event_type,
-- source_row_id) next to the canonical name, so no source meaning is lost.
-- A NULL source timestamp produces no event; staging flags count those rows.
with event_map as (
    select * from {{ ref('seed_event_type_map') }}
    where is_active
),

ed_stays as (
    select * from {{ ref('stg_mimic_ed__edstays') }}
),

lab_results as (
    select * from {{ ref('stg_mimic_hosp__labevents') }}
),

lab_specimens as (
    select specimen_id, lab_priority, lab_category from {{ ref('int_lab_specimens') }}
),

lab_attribution as (
    select specimen_id, ed_stay_id, ed_attribution_status
    from {{ ref('int_lab_specimens__ed_attributed') }}
),

ed_candidates as (
    {% for col in ['intime', 'outtime'] %}
    select
        'ED_VISIT'                                     as workflow_type,
        stay_id                                        as workflow_id,
        subject_id,
        'mimic_ed.edstays'                             as source_table,
        '{{ col }}'                                    as source_column,
        stay_id                                        as source_row_id,
        {{ col }}_ts                                   as event_ts,
        'emergency_department'                         as care_setting,
        stay_id                                        as ed_stay_id,
        cast(null as varchar)                          as lab_priority,
        cast(null as varchar)                          as lab_category
    from ed_stays
    {% if not loop.last %}union all{% endif %}
    {% endfor %}
),

lab_candidates as (
    {% for col in ['charttime', 'storetime'] %}
    select
        'LAB_SPECIMEN'                                 as workflow_type,
        lab_results.specimen_id                        as workflow_id,
        lab_results.subject_id,
        'mimic_hosp.labevents'                         as source_table,
        '{{ col }}'                                    as source_column,
        lab_results.labevent_id                        as source_row_id,
        lab_results.{{ col }}_ts                       as event_ts,
        case lab_attribution.ed_attribution_status
            when 'attributed' then 'emergency_department'
            when 'ambiguous_stay_match' then 'ambiguous_ed_stay'
            else 'not_ed_attributed'
        end                                            as care_setting,
        lab_attribution.ed_stay_id,
        lab_specimens.lab_priority,
        lab_specimens.lab_category
    from lab_results
    inner join lab_specimens
        on lab_results.specimen_id = lab_specimens.specimen_id
    inner join lab_attribution
        on lab_results.specimen_id = lab_attribution.specimen_id
    {% if not loop.last %}union all{% endif %}
    {% endfor %}
),

candidates as (
    select * from ed_candidates
    union all
    select * from lab_candidates
)

select
    {{ dbt_utils.generate_surrogate_key(['candidates.source_table', 'candidates.source_column',
                                         'candidates.source_row_id']) }} as event_key,
    candidates.workflow_type,
    candidates.workflow_id,
    candidates.subject_id,
    event_map.canonical_event,
    event_map.source_event_type,
    candidates.source_table,
    candidates.source_column,
    candidates.source_row_id,
    candidates.event_ts,
    extract(hour from candidates.event_ts)                 as event_hour_of_day,
    candidates.care_setting,
    candidates.ed_stay_id,
    candidates.lab_priority,
    candidates.lab_category
from candidates
inner join event_map
    on candidates.source_table = event_map.source_table
    and candidates.source_column = event_map.source_column
    and candidates.workflow_type = event_map.workflow_type
where candidates.event_ts is not null
