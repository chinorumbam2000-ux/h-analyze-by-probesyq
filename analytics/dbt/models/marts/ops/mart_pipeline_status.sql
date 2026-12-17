-- Grain: one row per dbt relation (source table, seed or model) of the main build.
-- Built LAST, after the CLI has written run metadata into raw_meta (h_analyze/
-- pipeline_status.py parses dbt's run_results.json and manifest.json and counts rows):
--   uv run h-analyze build  ->  dbt build (all but this) -> collect -> dbt build (this)
-- row_count: rows in the relation; input_row_count: sum of rows in its direct parents;
-- eligible/excluded: only for relations with an is_tat_eligible column.
-- Test counts: generic tests attached to the node, plus singular tests that read it.
-- pipeline_run_completed_at is when THIS pipeline run finished, from dbt's run results.
-- It is not a source freshness time: the open demo sources are static, versioned files.
with relations as (
    select * from {{ source('raw_meta', 'relation_metrics') }}
),

results as (
    select * from {{ source('raw_meta', 'dbt_node_results') }}
),

node_status as (
    select unique_id, status
    from results
    where resource_type in ('model', 'seed')
),

test_counts as (
    select
        tested_node,
        count(*) filter (where status = 'pass')            as n_tests_passed,
        count(*) filter (where status = 'warn')            as n_tests_warned,
        count(*) filter (where status in ('fail', 'error')) as n_tests_failed,
        count(*) filter (where status = 'skipped')         as n_tests_skipped
    from results
    where resource_type in ('test', 'unit_test')
    group by tested_node
),

run_info as (
    select any_value(dbt_invocation_id) as dbt_invocation_id,
           max(run_completed_at)        as pipeline_run_completed_at
    from results
)

select
    relations.node_unique_id,
    relations.node_name,
    relations.resource_type,
    relations.layer,
    relations.materialization,
    relations.relation_name,
    relations.row_count,
    relations.input_row_count,
    relations.n_parent_relations,
    relations.eligible_rows,
    relations.excluded_rows,
    case when relations.eligible_rows + relations.excluded_rows > 0
         then relations.excluded_rows / (relations.eligible_rows + relations.excluded_rows)
    end                                                    as exclusion_rate,
    coalesce(node_status.status,
             case when relations.resource_type = 'source' then 'loaded' end) as build_status,
    coalesce(test_counts.n_tests_passed, 0)                as n_tests_passed,
    coalesce(test_counts.n_tests_warned, 0)                as n_tests_warned,
    coalesce(test_counts.n_tests_failed, 0)                as n_tests_failed,
    coalesce(test_counts.n_tests_skipped, 0)               as n_tests_skipped,
    run_info.dbt_invocation_id,
    run_info.pipeline_run_completed_at,
    {{ data_tier() }}                                      as data_tier
from relations
left join node_status
    on relations.node_unique_id = node_status.unique_id
left join test_counts
    on relations.node_unique_id = test_counts.tested_node
cross join run_info
