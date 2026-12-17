-- Error: eligible rows have a non-negative duration and no reason; excluded rows always
-- carry a controlled reason. (Blueprint §8: no negative TAT among eligible rows.)
select tat_key, is_tat_eligible, tat_minutes, exclusion_reason
from {{ ref('fct_turnaround_times') }}
where (is_tat_eligible and (tat_minutes is null or tat_minutes < 0 or exclusion_reason is not null))
   or (not is_tat_eligible and exclusion_reason is null)
