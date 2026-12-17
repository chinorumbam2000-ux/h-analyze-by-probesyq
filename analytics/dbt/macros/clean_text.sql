{#- Deterministic text normalisation used in staging: trim, and empty string -> NULL.
    Case and spelling are preserved (no reinterpretation of source values). -#}
{% macro clean_text(column) -%}
    nullif(trim({{ column }}), '')
{%- endmacro %}
