-- Grain: one row per workflow x ACTIVE TAT definition, for every workflow in the
-- definition's population (eligible or not: rows in the population are never dropped).
--
-- THE single interval engine (ADR-006). Every duration in every fact
-- (fct_turnaround_times, fct_ed_visits, fct_lab_specimens, fct_lab_results,
-- fct_workflow_stage_durations) is read from this model; no fact recomputes a TAT.
--
-- Driven by configuration:
--   seed_tat_definitions  -> population, start/end events, first/last selection,
--                            requires_complete_event_set, flag_zero_duration, threshold
--   int_workflow_populations -> which workflows each population contains
--   seed_dq_reason_codes  -> controlled reason vocabulary and precedence; the primary
--                            exclusion_reason is the applicable reason with the lowest
--                            precedence, and all applicable reasons are kept as a list.
with definitions as (
    select * from {{ ref('seed_tat_definitions') }}
    where is_active
),

populations as (
    select * from {{ ref('int_workflow_populations') }}
),

workflows as (
    select * from {{ ref('int_workflows') }}
),

milestones as (
    select * from {{ ref('int_workflow_event_milestones') }}
),

reason_codes as (
    select * from {{ ref('seed_dq_reason_codes') }}
    where reason_kind in ('scope_exclusion', 'data_exclusion')
),

population as (
    select
        workflows.*,
        definitions.tat_definition_code,
        definitions.population_code,
        definitions.start_event,
        definitions.start_selection,
        definitions.end_event,
        definitions.end_selection,
        definitions.requires_complete_event_set,
        definitions.flag_zero_duration,
        definitions.review_threshold_minutes
    from definitions
    inner join populations
        on definitions.population_code = populations.population_code
        and definitions.workflow_type = populations.workflow_type
    inner join workflows
        on populations.workflow_type = workflows.workflow_type
        and populations.workflow_id = workflows.workflow_id
),

timed as (
    select
        population.*,
        case population.start_selection
            when 'first' then start_ms.first_event_ts
            when 'last' then start_ms.last_event_ts
        end                                                as start_ts,
        case population.end_selection
            when 'first' then end_ms.first_event_ts
            when 'last' then end_ms.last_event_ts
        end                                                as end_ts
    from population
    left join milestones as start_ms
        on population.workflow_type = start_ms.workflow_type
        and population.workflow_id = start_ms.workflow_id
        and population.start_event = start_ms.canonical_event
    left join milestones as end_ms
        on population.workflow_type = end_ms.workflow_type
        and population.workflow_id = end_ms.workflow_id
        and population.end_event = end_ms.canonical_event
),

measured as (
    select
        *,
        {{ minutes_between('start_ts', 'end_ts') }}        as tat_minutes
    from timed
),

-- Which controlled reasons apply to each row (a row may have several).
applicable_reasons as (
    select
        measured.workflow_type,
        measured.workflow_id,
        measured.tat_definition_code,
        reason_codes.reason_code,
        reason_codes.precedence
    from measured
    inner join reason_codes
        on (reason_codes.reason_code = measured.scope_exclusion_reason)
        or (reason_codes.reason_code = 'missing_start_timestamp' and measured.start_ts is null)
        or (reason_codes.reason_code = 'missing_end_timestamp' and measured.end_ts is null)
        or (reason_codes.reason_code = 'incomplete_result_set'
            and measured.requires_complete_event_set
            and measured.result_completeness_status = 'partial')
        or (reason_codes.reason_code = 'negative_duration' and measured.tat_minutes < 0)
),

primary_reason as (
    select
        workflow_type,
        workflow_id,
        tat_definition_code,
        arg_min(reason_code, precedence)                   as exclusion_reason,
        string_agg(reason_code, ',' order by precedence)   as exclusion_reasons_all
    from applicable_reasons
    group by workflow_type, workflow_id, tat_definition_code
)

select
    measured.*,
    primary_reason.exclusion_reason,
    primary_reason.exclusion_reasons_all,
    primary_reason.exclusion_reason is null                as is_tat_eligible,
    primary_reason.exclusion_reason is null
        and measured.tat_minutes = 0                       as is_zero_duration,
    primary_reason.exclusion_reason is null
        and measured.tat_minutes = 0
        and measured.flag_zero_duration                    as is_zero_duration_flagged,
    primary_reason.exclusion_reason is null
        and measured.tat_minutes > measured.review_threshold_minutes
                                                           as exceeds_review_threshold
from measured
left join primary_reason
    on measured.workflow_type = primary_reason.workflow_type
    and measured.workflow_id = primary_reason.workflow_id
    and measured.tat_definition_code = primary_reason.tat_definition_code
