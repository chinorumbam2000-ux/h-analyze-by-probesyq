{#- Duration in decimal minutes between two timestamps (end - start).
    Negative results are returned, not hidden: callers flag them (negative_duration).
    MIMIC timestamps are naive local clock times on a per-patient shifted calendar
    (ADR-002); daylight-saving transitions cannot be detected after the shift. -#}
{% macro minutes_between(start_ts, end_ts) -%}
    (epoch({{ end_ts }}) - epoch({{ start_ts }})) / 60.0
{%- endmacro %}
