-- ADR-002 guard (error): analytical layers must not expose calendar derivations of
-- MIMIC's per-patient shifted dates (date, weekday, week, month, quarter, season, year)
-- nor DATE-typed columns. Hour of day is allowed; era (anchor_year_group) is allowed.
-- This stops a dashboard or AI tool from reading invalid calendar trends off a mart.
select table_schema, table_name, column_name, data_type
from information_schema.columns
where table_catalog = current_database()
  and (table_schema like '%\_core' escape '\' or table_schema like '%\_ops' escape '\'
       or table_schema like '%\_marts' escape '\')
  and (
        regexp_matches(lower(column_name),
            '(date|weekday|week|day_of_week|dow|month|quarter|season|year|calendar)')
        or upper(data_type) = 'DATE'
      )
  and lower(column_name) not in ('anchor_year_group')
