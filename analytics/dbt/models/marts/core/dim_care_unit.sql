-- Grain: one row per care unit named in transfers (non-discharge rows), plus three
-- special members so every specimen has a key and none is dropped:
--   UNATTRIBUTED  collection time falls in no transfer interval
--   AMBIGUOUS     collection time falls in more than one transfer interval
--   UNNAMED       one matching transfer interval, but its careunit is NULL
-- care_unit_key = md5(careunit). is_ed_named_unit is a NAME-BASED convenience flag
-- (careunit starting 'Emergency Department'); it is not the ED-stay attribution.
with units as (
    select distinct careunit
    from {{ ref('stg_mimic_hosp__transfers') }}
    where not is_discharge_event
      and careunit is not null
)

select
    md5(careunit)                                          as care_unit_key,
    careunit                                               as care_unit_name,
    'transfers.careunit'                                   as member_source,
    careunit like 'Emergency Department%'                  as is_ed_named_unit,
    false                                                  as is_special_member
from units

union all
select 'UNATTRIBUTED', 'Unattributed (no matching transfer interval)', 'special', false, true
union all
select 'AMBIGUOUS', 'Ambiguous (overlapping transfer intervals)', 'special', false, true
union all
select 'UNNAMED', 'Transfer interval without a care unit name', 'special', false, true
