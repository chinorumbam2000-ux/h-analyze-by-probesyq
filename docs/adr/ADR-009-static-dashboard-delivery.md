# ADR-009: Recruiter dashboard: React + ECharts on a build-time static snapshot, GitHub Pages (Phase 5)

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-17 |
| Amends | Master Blueprint §15 (public demo) and the hosting row of §17 (decided now for the static site); builds on ADR-004, ADR-007 and ADR-008 |

## Context

Phase 5 publishes the first public, no-login H-Analyze dashboard, built for recruiters, on free hosting. It must:

- show governed results only, never recalculating a metric in the browser;
- be honest about its data tier;
- support filtering without shipping row-level data;
- never publish stale or hand-made data.

## Decisions

1. **Stack.** React + TypeScript + Vite + Tailwind CSS, with one chart library.
2. **Chart library: Apache ECharts** (tree-shaken `echarts/core`, SVG renderer). It covers every visual type the governed products declare in one library:
   - bar, stacked and line charts;
   - donut, scatter (including log axes) and heatmap (with a visual map);
   - histogram and box plot (native);
   - reference lines (`markLine`) and stage visuals;
   - accessible tooltips, the ARIA description module and responsive resizing.

   It is loaded lazily in its own chunk. Recharts and Nivo were not chosen: neither ships a box plot, and Nivo also needs separate packages per chart type. Vega-Lite was not chosen because it adds a grammar layer and a heavier runtime. The stage bar, KPI tiles and tables are plain HTML, which reads and scales better than canvas.
3. **Data provider seam.** Pages read a `DashboardDataProvider`. Phase 5 implements `StaticSnapshotProvider`, which reads the exported snapshot. A future `LiveAnalyticsProvider` can call a thin service over the same `AnalyticsEngine.query` and return the same shapes, without changing pages.
4. **No frontend calculations.** The browser plots snapshot values and prints snapshot `display` strings:
   - target status, thresholds, shares and n come from the snapshot;
   - colours come from the registry's design tokens;
   - the only arithmetic is presentation: axis ticks and the colour domain of a heatmap.

   Unit tests check that plotted values equal exported values.
5. **Filtering from pre-generated, audited slices.** For each page filter value, the export re-runs the visuals that should follow the filter (single-filter slices) and audits them jointly with the base pages (ADR-008). Each visual declares how it responds:
   - *filtered* (re-sliced);
   - *highlighted* (it already shows the filter's groups);
   - *all records* (deliberately not sliced, with a reason);
   - *all groups* (2-D views);
   - *N/A* (the engine's reason).

   One filter is active at a time, because combined filters would cut groups below the disclosure threshold. There are no calendar controls (ADR-002). Clicking a category of a chart grouped by a page-filter dimension sets that filter (cross-filtering).
6. **Built in the deploy, never committed.** `.github/workflows/pages.yml` runs only after CI succeeds on a push to `main`, on exactly that commit. It:
   1. downloads the open demo (bounded retries, SHA-256);
   2. rebuilds and tests the warehouse;
   3. runs the Python tests;
   4. exports and audits the snapshot;
   5. scans it;
   6. builds the site;
   7. runs unit, data-consistency and browser tests at four viewports;
   8. writes `build_info.json` from the real JUnit reports;
   9. scans the built site again;
   10. deploys.

   The snapshot lives in `generated/` and `web/public/data/`; both are gitignored and guarded by the leak guard. No JSON is maintained by hand.
7. **No fallback snapshot.** If PhysioNet is unavailable, the build fails clearly (exit code 3, "upstream download failure") and nothing is deployed, so the previous site stays live as it was. A versioned fallback snapshot was considered and rejected. It would need a policy decision on committing or storing generated aggregates, and it would risk serving data whose provenance a visitor cannot see. Any future fallback needs its own ADR.
8. **GitHub Pages**, served from `https://chinorumbam2000-ux.github.io/h-analyze-by-probesyq/`. It uses hash routing (no server rewrites), the base path `/h-analyze-by-probesyq/`, no paid hosting, no cookies, analytics or third-party requests.
9. **Wording.** The site is "an interactive analytical dashboard", "a static recruiter demo backed by reproducible governed analytics". It is not a full-stack application, because there is no live backend, and not a clinical system. Every page shows the tier "Open MIMIC demo · Illustrative sample".
10. **No AI in Phase 5.** "Ask H-Analyze" appears only as a non-interactive "coming next" marker.

## Consequences

- Every deploy is a full, reproducible rebuild from public sources. Deploy time is dominated by the dbt build, the Python tests and the joint disclosure audit: minutes, which is acceptable.
- Filtered views exist only for declared filter values; arbitrary ad-hoc combinations need the future live provider, which will apply the same disclosure audit per request.
- The technical-proof panel's counts (dbt models and tests, registry size, audit figures, application test counts) are read from the manifest, the registry and `build_info.json`, never typed by hand.
