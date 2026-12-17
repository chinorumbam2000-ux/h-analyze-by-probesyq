-- Grain: one row per workflow stage. Stages are TAT definitions arranged in a pathway
-- whose stages add up exactly to the pathway total (seed_workflow_pathways). Only
-- source-supported events form stages; nothing is invented (ADR-003).
with stages as (
    select * from {{ ref('seed_workflow_stages') }}
),

pathways as (
    select * from {{ ref('seed_workflow_pathways') }}
),

definitions as (
    select tat_definition_code, start_event, end_event, support_status
    from {{ ref('seed_tat_definitions') }}
)

select
    stages.stage_code,
    stages.display_name                                    as stage_label,
    stages.stage_order,
    stages.pathway_code,
    pathways.display_name                                  as pathway_label,
    pathways.workflow_type,
    pathways.population_code,
    pathways.total_tat_definition_code,
    stages.tat_definition_code,
    definitions.start_event,
    definitions.end_event,
    definitions.support_status
from stages
inner join pathways
    on stages.pathway_code = pathways.pathway_code
inner join definitions
    on stages.tat_definition_code = definitions.tat_definition_code
