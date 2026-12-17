-- Guard (error): medians/percentiles are computed at query time from eligible detail
-- rows, never stored for later roll-up (Blueprint §6.4, docs/metrics.md). Phase 4 may
-- add fixed-grain, explicitly non-additive mart columns through an ADR.
select table_schema, table_name, column_name
from information_schema.columns
where table_catalog = current_database()
  and (table_schema like '%\_core' escape '\' or table_schema like '%\_ops' escape '\'
       or table_schema like '%\_intermediate' escape '\')
  and regexp_matches(lower(column_name), '(median|percentile|quantile|^p[0-9]{2}_|_p[0-9]{2}$|_p[0-9]{2}_)')
