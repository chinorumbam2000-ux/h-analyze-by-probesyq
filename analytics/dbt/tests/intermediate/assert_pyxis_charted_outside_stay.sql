-- Surfaces Pyxis rows charted before ED arrival or after ED departure. They are kept and
-- counted (ops_data_quality_flags) but never used for the milestone. Severity warn.
-- Demo baseline: 53 of 1,082 rows (4 before arrival, 49 after departure).
{{ config(severity='warn') }}
select pyxis_row_key, stay_id, charttime_ts, stay_interval_status
from {{ ref('int_ed_pyxis__stay_window') }}
where stay_interval_status in ('before_arrival', 'after_departure')
