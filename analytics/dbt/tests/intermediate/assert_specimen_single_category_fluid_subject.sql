-- Phase 1 test: a specimen has one patient, one lab category and one fluid, so
-- specimen-level attributes (and the Blood Gas scope rule) are well defined. Demo: 0.
select specimen_id, n_distinct_subjects, n_distinct_categories, n_distinct_fluids
from {{ ref('int_lab_specimens') }}
where n_distinct_subjects > 1 or n_distinct_categories > 1 or n_distinct_fluids > 1
