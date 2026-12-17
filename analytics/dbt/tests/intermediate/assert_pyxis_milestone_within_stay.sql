-- Error: the Pyxis medication milestone only uses charting inside the stay window, so
-- arrival -> first Pyxis charting can never be negative or after departure.
select ms.workflow_id, ms.first_event_ts, ms.last_event_ts, stays.intime_ts, stays.outtime_ts
from {{ ref('int_workflow_event_milestones') }} as ms
inner join {{ ref('stg_mimic_ed__edstays') }} as stays
    on ms.workflow_id = stays.stay_id
where ms.workflow_type = 'ED_VISIT'
  and ms.canonical_event in ('ED_PYXIS_MED_CHARTED', 'ED_LAB_SPECIMEN_COLLECTED')
  and (ms.first_event_ts < stays.intime_ts or ms.last_event_ts > stays.outtime_ts)
