import { useEffect, useRef } from "react";
import { useLoad } from "../data/context";
import type { Manifest, Registry, SlicePage } from "../data/types";
import FilterBar from "../components/FilterBar";
import { Findings, PipelineLineage } from "../components/Pipeline";
import VisualCard from "../components/VisualCard";
import type { ActiveFilter } from "../lib/filters";
import { crossFilterDimension, resolveVisual, slicePath } from "../lib/filters";
import type { PageDef } from "../lib/route";
import { hrefFor } from "../lib/route";

const WIDE = new Set(["heatmap", "table", "funnel"]);
const IN_PANELS = new Set(["finding_ed_flags", "finding_negative_admission"]);

const NOTES: Record<string, string[]> = {
  executive_overview: ["Medians are calculated from eligible detail rows.", "Demo targets are illustrative."],
  ed_flow: ["Medians are calculated from eligible detail rows.", "Calendar trends are unavailable because MIMIC dates are shifted."],
  lab_performance: ["Medians are calculated from eligible detail rows.", "Correlation does not establish causation.", "Demo targets are illustrative."],
  workflow_bottlenecks: ["Stage means can be decomposed additively. Medians cannot.", "Only complete paths, where every stage is measurable, are included."],
  data_quality: ["Exclusion accounting is shown exactly: it describes pipeline processing, not a patient group."],
};

function Explore({ onGo }: { onGo: (slug: string, f: ActiveFilter | null) => void }) {
  const items: { text: string; slug: string; filter: ActiveFilter | null }[] = [
    { text: "Compare STAT and routine first-result times against their demo targets", slug: "lab", filter: { dimension: "lab_priority", value: "STAT" } },
    { text: "Filter ED Flow to ESI 2 stays and see which views follow the filter", slug: "ed-flow", filter: { dimension: "acuity", value: "ESI_2" } },
    { text: "See which stage holds most of the measurable ED and lab time", slug: "bottlenecks", filter: null },
    { text: "Check what was excluded from each measure, and why", slug: "data-quality", filter: null },
    { text: "Ask H-Analyze a question in plain English, with evidence for every number", slug: "ask", filter: null },
  ];
  return (
    <section className="card card-wide explore" aria-labelledby="explore-h" data-testid="explore">
      <h2 id="explore-h" className="card-question">
        What to explore
      </h2>
      <ol>
        {items.map((it) => (
          <li key={it.text}>
            <a
              href={hrefFor(it.slug, it.filter)}
              onClick={(e) => {
                e.preventDefault();
                onGo(it.slug, it.filter);
              }}
            >
              {it.text}
            </a>
          </li>
        ))}
        <li>Hover or tap any bar for its n, demo-target status and reading note; switch a chart to its table view for exact values.</li>
      </ol>
    </section>
  );
}

export interface PageProps {
  def: PageDef;
  filter: ActiveFilter | null;
  /** Visual to scroll to and highlight (deep link from Ask H-Analyze). */
  focus?: string | null;
  manifest: Manifest;
  registry: Registry;
  onFilter: (f: ActiveFilter | null) => void;
  onGo: (slug: string, f: ActiveFilter | null) => void;
}

export default function Page({ def, filter, focus = null, manifest, registry, onFilter, onGo }: PageProps) {
  const page = useLoad((p) => p.page(def.product), def.product);
  const doc = page.status === "ready" ? page.data : null;
  const path = doc ? slicePath(doc, filter) : null;
  const active = path ? filter : null;
  const slice = useLoad<SlicePage | null>((p) => (path ? p.slice(path) : Promise.resolve(null)), path ?? "none");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = `${def.nav} · H-Analyze by ProbeSyQ`;
  }, [def]);

  // Deep link from Ask H-Analyze: scroll to the visual, focus it and highlight it briefly.
  const ready = page.status === "ready";
  useEffect(() => {
    if (!ready || !focus) return;
    const el = document.querySelector<HTMLElement>(`[data-visual="${focus}"]`);
    if (!el) return;
    el.setAttribute("tabindex", "-1");
    el.classList.add("card-focus");
    if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
    const t = window.setTimeout(() => el.classList.remove("card-focus"), 4000);
    return () => window.clearTimeout(t);
  }, [ready, focus]);

  if (page.status === "error") {
    return (
      <div role="alert" className="card card-wide">
        <h1 className="page-title">{def.heading}</h1>
        <p>This page's data could not be loaded ({page.error.message}). No numbers are shown rather than stale or partial ones.</p>
      </div>
    );
  }
  if (!doc) return <p className="loading" aria-live="polite">Loading {def.nav}…</p>;

  const sliceDoc = slice.status === "ready" ? slice.data : null;
  const tokens = registry.design_tokens;
  const visuals = doc.visuals.filter((v) => !IN_PANELS.has(v.key));
  const kpis = visuals.filter((v) => v.visual === "kpi");
  const charts = visuals.filter((v) => v.visual !== "kpi");
  const filterIgnored = filter && !active;

  const card = (v: (typeof visuals)[number]) => (
    <VisualCard
      key={v.key}
      resolved={resolveVisual(v, active, sliceDoc)}
      registry={registry}
      tokens={tokens}
      crossFilter={crossFilterDimension(doc, v)}
      activeFilter={active}
      onFilter={onFilter}
      wide={WIDE.has(v.visual)}
    />
  );

  return (
    <div className="page" data-testid={`page-${def.slug}`}>
      <header className="page-head">
        <h1 ref={heading} className="page-title" tabIndex={-1}>
          {def.heading}
        </h1>
        <p className="page-question">{def.question}</p>
        <ul className="page-notes">
          {(NOTES[def.product] ?? []).map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </header>
      {filterIgnored && (
        <p role="status" className="notice">
          The filter in the link is not available on this page, so all records are shown.
        </p>
      )}
      <FilterBar filters={doc.filters} active={active} onChange={onFilter} loading={!!path && slice.status === "loading"} />
      {def.product === "executive_overview" && <Explore onGo={onGo} />}
      {kpis.length > 0 && (
        <section aria-label="Headline figures" className="kpi-grid">
          {kpis.map(card)}
        </section>
      )}
      {def.product === "data_quality" && (
        <div className="grid-cards">
          <PipelineLineage page={doc} manifest={manifest} registry={registry} />
          <Findings page={doc} />
        </div>
      )}
      <section aria-label="Charts" className="grid-cards">
        {charts.map(card)}
      </section>
    </div>
  );
}
