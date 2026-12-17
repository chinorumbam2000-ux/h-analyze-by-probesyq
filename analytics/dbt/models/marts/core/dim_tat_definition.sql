-- Grain: one row per TAT definition (active and inactive), with its population.
-- Business meaning, limitation and support status travel with every metric built on it.
with definitions as (
    select * from {{ ref('seed_tat_definitions') }}
),

populations as (
    select * from {{ ref('seed_tat_populations') }}
)

select
    definitions.tat_definition_code,
    definitions.display_name,
    definitions.workflow_type,
    definitions.population_code,
    populations.display_name                               as population_label,
    populations.membership_rule                            as population_rule,
    definitions.start_event,
    definitions.start_selection,
    definitions.end_event,
    definitions.end_selection,
    definitions.unit,
    definitions.eligibility_rule,
    definitions.support_status,
    definitions.requires_complete_event_set,
    definitions.flag_zero_duration,
    definitions.review_threshold_minutes,
    definitions.known_limitation,
    definitions.is_active
from definitions
left join populations
    on definitions.population_code = populations.population_code
