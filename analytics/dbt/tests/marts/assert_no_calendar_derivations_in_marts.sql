-- ADR-002 guard (error): analytical layers must not expose calendar derivations of
-- MIMIC's per-patient shifted dates (date, weekday, week, month, quarter, season, year)
-- nor DATE-typed columns, and every TIMESTAMP they expose must be named *_shifted so no
-- consumer mistakes it for a real calendar time. Covers intermediate models, all core
-- dimensions and facts, and ops marts. Hour of day, shift and day-part are allowed;
-- era (anchor_year_group) is allowed. pipeline_run_completed_at is a real run time of
-- this pipeline (not patient data) and is the only allowed unshifted timestamp.
with columns as (
    select table_schema, table_name, column_name, data_type
    from information_schema.columns
    where table_catalog = current_database()
      and (table_schema like '%\_core' escape '\' or table_schema like '%\_ops' escape '\'
           or table_schema like '%\_marts' escape '\'
           or table_schema like '%\_intermediate' escape '\')
)

select table_schema, table_name, column_name, data_type, 'calendar derivation' as problem
from columns
where (
        regexp_matches(lower(column_name),
            '(date|weekday|week|day_of_week|dow|month|quarter|season|year|calendar)')
        or upper(data_type) = 'DATE'
      )
  and lower(column_name) not in ('anchor_year_group')

union all

select table_schema, table_name, column_name, data_type, 'unshifted timestamp name'
from columns
where upper(data_type) like 'TIMESTAMP%'
  and table_schema not like '%\_intermediate' escape '\'
  and not lower(column_name) like '%\_shifted' escape '\'
  and lower(column_name) not in ('pipeline_run_completed_at')
