-- Grain: one row per workflow x canonical event.
-- Collapses repeated occurrences of an event into first/last timestamps and keeps the
-- evidence: how many source rows carried the event and how many distinct times.
-- Duplicate detection: repeats with the SAME timestamp are expected for lab collection
-- (charttime is repeated on every result row); DIFFERENT timestamps for an event mapped
-- as 'one' per workflow are a conflict (tested in assert_single_valued_events_are_single).
with events as (
    select * from {{ ref('int_workflow_events__unioned') }}
),

event_map as (
    select distinct canonical_event, workflow_type, expected_distinct_per_workflow
    from {{ ref('seed_event_type_map') }}
    where is_active
)

select
    events.workflow_type,
    events.workflow_id,
    events.canonical_event,
    min(events.event_ts)                                   as first_event_ts,
    max(events.event_ts)                                   as last_event_ts,
    count(*)                                               as n_source_events,
    count(distinct events.event_ts)                        as n_distinct_event_ts,
    any_value(event_map.expected_distinct_per_workflow)    as expected_distinct_per_workflow,
    count(*) > count(distinct events.event_ts)             as has_repeated_occurrences,
    any_value(event_map.expected_distinct_per_workflow) = 'one'
        and count(distinct events.event_ts) > 1            as has_conflicting_occurrences
from events
inner join event_map
    on events.canonical_event = event_map.canonical_event
    and events.workflow_type = event_map.workflow_type
group by events.workflow_type, events.workflow_id, events.canonical_event
