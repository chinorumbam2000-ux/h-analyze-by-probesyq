-- Grain: one row per workflow x source row x mapped source timestamp column (non-null).
--
-- The shared event model. Each source exposes its candidate timestamp columns below;
-- seed_event_type_map decides, per workflow type, which are active and what canonical
-- event they become. Source identity is preserved (source_table, source_column,
-- source_event_type, source_row_id) next to the canonical name, so no source meaning is
-- lost. A NULL source timestamp produces no event; staging flags count those rows.
--
-- Workflow types and the events they receive:
--   ED_VISIT      edstays.intime/outtime; admissions.admittime of the linked admission;
--                 labevents.charttime of specimens ATTRIBUTED to the stay; pyxis.charttime
--                 of rows charted inside the stay.
--   LAB_SPECIMEN  labevents.charttime/storetime of every row of the specimen.
--   LAB_RESULT    labevents.charttime/storetime of the row itself.
with event_map as (
    select * from {{ ref('seed_event_type_map') }}
    where is_active
),

ed_stays as (
    select * from {{ ref('int_ed_stays__enriched') }}
),

lab_results as (
    select * from {{ ref('stg_mimic_hosp__labevents') }}
),

lab_attribution as (
    select specimen_id, ed_stay_id, ed_attribution_status
    from {{ ref('int_lab_specimens__ed_attributed') }}
),

pyxis as (
    select * from {{ ref('int_ed_pyxis__stay_window') }}
),

candidates as (
    {% for col in ['intime', 'outtime'] %}
    select
        'ED_VISIT'                                     as workflow_type,
        stay_id                                        as workflow_id,
        subject_id,
        'mimic_ed.edstays'                             as source_table,
        '{{ col }}'                                    as source_column,
        cast(stay_id as varchar)                       as source_row_id,
        {{ col }}_ts                                   as event_ts
    from ed_stays
    union all
    {% endfor %}

    -- linked hospital admission (existence and same patient checked in the stay model)
    select
        'ED_VISIT', stay_id, subject_id,
        'mimic_hosp.admissions', 'admittime', cast(hadm_id as varchar), admittime_ts
    from ed_stays
    where has_linked_admission

    union all

    -- collection of each lab specimen attributed to the stay (one event per result row;
    -- repeats of the same specimen time collapse in the milestone model)
    select
        'ED_VISIT', lab_attribution.ed_stay_id, lab_results.subject_id,
        'mimic_hosp.labevents', 'charttime', cast(lab_results.labevent_id as varchar),
        lab_results.charttime_ts
    from lab_results
    inner join lab_attribution
        on lab_results.specimen_id = lab_attribution.specimen_id
    where lab_attribution.ed_attribution_status = 'attributed'

    union all

    -- Pyxis medication charting inside the stay window only
    select
        'ED_VISIT', stay_id, subject_id,
        'mimic_ed.pyxis', 'charttime', pyxis_row_key, charttime_ts
    from pyxis
    where stay_interval_status = 'within_stay'

    {% for wf, id_col in [('LAB_SPECIMEN', 'specimen_id'), ('LAB_RESULT', 'labevent_id')] %}
    {% for col in ['charttime', 'storetime'] %}
    union all
    select
        '{{ wf }}', {{ id_col }}, subject_id,
        'mimic_hosp.labevents', '{{ col }}', cast(labevent_id as varchar), {{ col }}_ts
    from lab_results
    {% endfor %}
    {% endfor %}
)

select
    {{ dbt_utils.generate_surrogate_key(['candidates.workflow_type', 'candidates.workflow_id',
                                         'candidates.source_table', 'candidates.source_column',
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
    extract(hour from candidates.event_ts)                 as event_hour_of_day
from candidates
inner join event_map
    on candidates.source_table = event_map.source_table
    and candidates.source_column = event_map.source_column
    and candidates.workflow_type = event_map.workflow_type
where candidates.event_ts is not null
