# Governed metric registry

The single source of truth for what H-Analyze may compute and show ([ADR-007](../../docs/adr/ADR-007-semantic-metrics-layer.md)).

| File | Holds |
|---|---|
| `metrics.yml` | Sources (governed relations), metric types, interpretation notes, every metric |
| `dimensions.yml` | Every dimension: columns per source, applicability, lookup or closed values, histogram bands |
| `policy.yml` | Data-tier labels, small-cell disclosure, target labels, the calendar rule, request limits |
| `products.yml` | Dashboard data products (one per page), visual shape rules, design tokens |

Targets are not here: they live in `analytics/dbt/seeds/seed_tat_targets.csv` and are read from the warehouse.

After changing any file:

```bash
uv run h-analyze metrics validate            # static checks, + warehouse checks when the demo is built
uv run h-analyze metrics docs                # regenerate the catalogue in docs/metrics.md and the matrix in docs/dashboard-requirements.md
uv run pytest tests/test_analytics_registry.py
```

Rules the validator enforces: closed sets of metric types, aggregations and condition operators; identifiers only (no SQL); distribution metrics only on detail facts (percentile rule); no calendar dimensions; product visuals that fit their visual form; every product request accepted by the engine.
