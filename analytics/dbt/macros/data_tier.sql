{#- Labels every analytical row with the tier of data it was built from, so later
    layers (dashboard, AI, exports) can apply the right disclosure rules (ADR-004). -#}
{% macro data_tier() -%}
    {%- if target.name == 'demo' -%} 'open_demo'
    {%- elif target.name == 'fixtures' -%} 'synthetic_fixture'
    {%- else -%} {{ exceptions.raise_compiler_error(
        "Unknown target '" ~ target.name ~ "'. Phase 2 supports 'demo' and 'fixtures' only "
        ~ "(credentialed builds are not enabled; see ADR-004).") }}
    {%- endif -%}
{%- endmacro %}
