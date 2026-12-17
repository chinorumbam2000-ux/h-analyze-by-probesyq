-- Surfaces ED stays that carry a hadm_id but whose disposition is not ADMITTED (mostly
-- observation admissions discharged home). They are outside the admitted population, so
-- admission is never assumed from hadm_id alone. Severity warn. Demo baseline: 22.
{{ config(severity='warn') }}
select stay_id, disposition, hadm_id, admission_type
from {{ ref('int_ed_stays__enriched') }}
where is_hadm_disposition_mismatch
