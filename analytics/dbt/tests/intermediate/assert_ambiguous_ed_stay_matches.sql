-- Surfaces specimens whose collection time falls in more than one ED stay window.
-- They are flagged ambiguous_stay_match and attributed to no stay (never to two).
-- Severity warn. Demo baseline: 0.
{{ config(severity='warn') }}
select specimen_id, n_matching_ed_stays
from {{ ref('int_lab_specimens__ed_attributed') }}
where ed_attribution_status = 'ambiguous_stay_match'
