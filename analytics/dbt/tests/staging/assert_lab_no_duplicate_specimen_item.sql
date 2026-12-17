-- Duplicate detection: more than one result row for the same specimen and lab item.
-- Severity warn: rows are kept and flagged (duplicate_specimen_item). Demo baseline: 0.
{{ config(severity='warn') }}
select specimen_id, itemid, count(*) as n_rows
from {{ ref('stg_mimic_hosp__labevents') }}
group by specimen_id, itemid
having count(*) > 1
