-- Grain: one row per lab item (itemid). Dictionary table.
with source as (
    select * from {{ source('mimic_hosp', 'd_labitems') }}
)

select
    cast(itemid as bigint)                                 as itemid,
    {{ clean_text('label') }}                              as label,
    {{ clean_text('fluid') }}                              as fluid,
    {{ clean_text('category') }}                           as category,
    _source_dataset,
    _data_tier
from source
