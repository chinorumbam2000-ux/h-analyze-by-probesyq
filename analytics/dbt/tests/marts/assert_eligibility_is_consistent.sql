-- Error: eligible rows have a non-negative duration and no reason; excluded rows always
-- carry a controlled reason (Blueprint §8: no negative TAT among eligible rows). Checked
-- on the TAT fact and on the stage fact (no negative stage duration may be used).
select 'fct_turnaround_times' as model, tat_key as row_key, is_tat_eligible, tat_minutes,
       exclusion_reason
from {{ ref('fct_turnaround_times') }}
where (is_tat_eligible and (tat_minutes is null or tat_minutes < 0 or exclusion_reason is not null))
   or (not is_tat_eligible and exclusion_reason is null)

union all

select 'fct_workflow_stage_durations', stage_duration_key, is_tat_eligible, stage_minutes,
       exclusion_reason
from {{ ref('fct_workflow_stage_durations') }}
where (is_tat_eligible and (stage_minutes is null or stage_minutes < 0))
   or (not is_tat_eligible and stage_minutes is not null)
   or (is_complete_path and (path_total_minutes is null or not is_tat_eligible))
