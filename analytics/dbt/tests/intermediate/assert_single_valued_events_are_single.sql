-- Config-driven duplicate/conflict test: events mapped as expected_distinct_per_workflow
-- = 'one' (e.g. a specimen's collection time) must have one distinct timestamp per
-- workflow. Repeats with the same time are fine; different times are a conflict.
-- Covers Phase 1 assert_specimen_single_collection_time. Demo baseline: 0.
select workflow_type, workflow_id, canonical_event, n_distinct_event_ts
from {{ ref('int_workflow_event_milestones') }}
where has_conflicting_occurrences
