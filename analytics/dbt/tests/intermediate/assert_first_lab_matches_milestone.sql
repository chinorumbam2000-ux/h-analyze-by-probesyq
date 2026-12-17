-- Error: the reusable first-lab model and the event-model milestone agree for every
-- stay: same first collection time, and a stay has the milestone iff it has an
-- attributed specimen. (Two independent derivations of the same linkage rule.)
with first_lab as (
    select * from {{ ref('int_ed_stays__first_lab_collection') }}
),

milestone as (
    select workflow_id as stay_id, first_event_ts
    from {{ ref('int_workflow_event_milestones') }}
    where workflow_type = 'ED_VISIT' and canonical_event = 'ED_LAB_SPECIMEN_COLLECTED'
)

select first_lab.stay_id, first_lab.first_lab_collection_ts, milestone.first_event_ts
from first_lab
full outer join milestone
    on first_lab.stay_id = milestone.stay_id
where first_lab.first_lab_collection_ts is distinct from milestone.first_event_ts
