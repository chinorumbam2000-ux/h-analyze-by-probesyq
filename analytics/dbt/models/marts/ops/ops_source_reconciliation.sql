-- Grain: one row per source table.
-- Source -> staging accounting: every raw row must reach staging (rows_lost = 0) and
-- the number of rows carrying a quality flag is reported, not hidden.
{% set tables = [
    ('mimic_ed', 'edstays', 'stg_mimic_ed__edstays', 'is_outtime_before_intime'),
    ('mimic_ed', 'triage', 'stg_mimic_ed__triage', 'is_acuity_missing'),
    ('mimic_ed', 'pyxis', 'stg_mimic_ed__pyxis', 'is_charttime_missing'),
    ('mimic_hosp', 'patients', 'stg_mimic_hosp__patients', 'false'),
    ('mimic_hosp', 'admissions', 'stg_mimic_hosp__admissions', 'is_dischtime_before_admittime'),
    ('mimic_hosp', 'transfers', 'stg_mimic_hosp__transfers', 'is_outtime_before_intime'),
    ('mimic_hosp', 'labevents', 'stg_mimic_hosp__labevents',
        'is_storetime_missing or is_storetime_before_charttime or is_duplicate_specimen_item'),
    ('mimic_hosp', 'd_labitems', 'stg_mimic_hosp__d_labitems', 'false'),
] %}

{% for src, tbl, stg, flag in tables %}
select
    '{{ src }}.{{ tbl }}'                                  as source_table,
    '{{ stg }}'                                            as staging_model,
    (select count(*) from {{ source(src, tbl) }})          as raw_rows,
    (select count(*) from {{ ref(stg) }})                  as staged_rows,
    (select count(*) from {{ source(src, tbl) }})
        - (select count(*) from {{ ref(stg) }})            as rows_lost,
    (select count(*) from {{ ref(stg) }} where {{ flag }}) as quality_flagged_rows,
    '{{ flag }}'                                           as quality_flag_rule,
    {{ data_tier() }}                                      as data_tier
{% if not loop.last %}union all{% endif %}
{% endfor %}
