-- Error: dim_time_of_day has exactly the 24 hours, each in one shift and one day-part;
-- dim_care_unit has its special members so no specimen lacks a key.
select 'hours' as check_name, count(*) as n
from {{ ref('dim_time_of_day') }}
having count(*) <> 24 or count(distinct hour_of_day) <> 24
union all
select 'care unit specials', count(*)
from {{ ref('dim_care_unit') }}
where care_unit_key in ('UNATTRIBUTED', 'AMBIGUOUS', 'UNNAMED')
having count(*) <> 3
