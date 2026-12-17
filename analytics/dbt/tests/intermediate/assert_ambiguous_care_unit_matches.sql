-- Surfaces specimens collected inside more than one transfer interval (overlapping ADT
-- rows). They get no care unit (AMBIGUOUS) rather than two. Severity warn. Demo: 0.
{{ config(severity='warn') }}
select specimen_id, n_matching_transfers
from {{ ref('int_lab_specimens__care_unit') }}
where care_unit_attribution_status = 'ambiguous_care_unit_match'
