-- Guard (error): medians/percentiles are computed at query time from eligible detail
-- rows, never stored for later roll-up (Blueprint §6.4, docs/metrics.md). Applies to
-- every analytical layer. tests/test_no_preaggregation.py also scans model SQL for
-- percentile functions. A future fixed-grain, explicitly non-additive mart would need
-- an ADR first.
select table_schema, table_name, column_name
from information_schema.columns
where table_catalog = current_database()
  and (table_schema like '%\_core' escape '\' or table_schema like '%\_ops' escape '\'
       or table_schema like '%\_intermediate' escape '\'
       or table_schema like '%\_marts' escape '\')
  and regexp_matches(lower(column_name),
      '(median|percentile|quantile|^p[0-9]{2}_|_p[0-9]{2}$|_p[0-9]{2}_|^avg_|^mean_)')
