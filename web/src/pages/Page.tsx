import { useEffect, useRef, useState } from "react";
import { useLoad } from "../data/context";
import type { Manifest, Registry, SlicePage, Visual } from "../data/types";
import FilterBar from "../components/FilterBar";
import { Findings, HealthSummary, PipelineLineage } from "../components/Pipeline";
import VisualCard from "../components/VisualCard";
import { publishedContext } from "../interpret/context";
import type { ActiveFilter } from "../lib/filters";
import { crossFilterDimension, resolveVisual, slicePath } from "../lib/filters";
import type { CardSpec, NextLink } from "../lib/layout";
import { LAYOUT, resolveFocus } from "../lib/layout";
import type { PageDef } from "../lib/route";
import { hrefFor } from "../lib/route";

const WIDE = new Set(["heatmap", "funnel"]);

const NOTES: Record<string, string[]> = {
  executive_overview: ["Medians are calculated from eligible detail rows.", "Targets are illustrative, not clinical standards."],
  ed_flow: ["Medians are calculated from eligible detail rows.", "Calendar trends are unavailable because MIMIC dates are shifted."],
  lab_performance: ["Medians are calculated from eligible detail rows.", "Correlation does not establish causation.", "Targets are illustrative, not clinical standards."],
  workflow_bottlenecks: ["Stage means are additive; medians are not.", "Only complete paths, where every stage is measurable, are included."],
  data_quality: ["Exclusion accounting is shown exactly: it describes pipeline processing, not a patient group."],
};

function Next({ links, onGo }: { links: NextLink[]; onGo: (slug: string, f: ActiveFilter | null) => void }) {
  return (
    <nav className="next-links" aria-label="Explore next" data-testid="explore">
      <ul>
        {links.map((l) => (
          <li key={l.slug}>
            <a
              href={hrefFor(l.slug)}
              onClick={(e) => {
                e.preventDefault();
                onGo(l.slug, null);
              }}
            >
              {l.text} <span aria-hidden="true">→</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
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
  const layout = LAYOUT[def.product] ?? { sections: [] };
  const target = focus ? resolveFocus(layout, focus) : null;

  // Selected alternate view per card, and whether "More detail" is open. A deep link selects the
  // view it names and opens "More detail" when needed, before the focus effect below runs.
  const [views, setViews] = useState<Record<string, number>>({});
  const [detailOpen, setDetailOpen] = useState(false);
  const [appliedFocus, setAppliedFocus] = useState<string | null>(null);
  if (focus !== appliedFocus) {
    setAppliedFocus(focus);
    if (target) {
      setViews((v) => ({ ...v, [target.card]: target.view }));
      if (target.inDetail) setDetailOpen(true);
    }
  }

  useEffect(() => {
    document.title = `${def.nav} · H-Analyze by ProbeSyQ`;
  }, [def]);

  // Deep link from Ask H-Analyze: scroll to the visual, focus it and highlight it briefly.
  const ready = page.status === "ready";
  const focusTarget = target?.target ?? null;
  useEffect(() => {
    if (!ready || !focusTarget) return;
    const el = document.querySelector<HTMLElement>(`[data-visual="${focusTarget}"]`);
    if (!el) return;
    el.setAttribute("tabindex", "-1");
    el.classList.add("card-focus");
    if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
    const t = window.setTimeout(() => el.classList.remove("card-focus"), 4000);
    return () => window.clearTimeout(t);
  }, [ready, focusTarget, focus]);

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
  const byKey = new Map(doc.visuals.map((v) => [v.key, v]));
  // The page as displayed (filtered when a slice is active): interpretations read its KPI rows.
  const shown = { ...doc, visuals: doc.visuals.map((v) => resolveVisual(v, active, sliceDoc).visual) };
  const filterIgnored = filter && !active;

  const card = (spec: CardSpec) => {
    if (spec.panel === "lineage") return <PipelineLineage key={spec.id} page={doc} manifest={manifest} registry={registry} />;
    if (spec.panel === "findings") return <Findings key={spec.id} page={doc} />;
    if (spec.panel === "health") return <HealthSummary key={spec.id} page={doc} />;
    const available = spec.views.map((k) => byKey.get(k)).filter((v): v is Visual => !!v);
    if (available.length === 0) return null;
    const index = Math.min(views[spec.id] ?? 0, available.length - 1);
    const v = available[index];
    const resolved = resolveVisual(v, active, sliceDoc);
    // Pathway cards: the complete-path n comes from the mean view when the total view lacks it.
    const first = resolveVisual(available[0], active, sliceDoc).visual;
    const stagePaths = v.visual === "stage_bar" ? first.result?.rows[0]?.values.complete_path_volume : undefined;
    return (
      <VisualCard
        key={spec.id}
        cardId={spec.id}
        resolved={resolved}
        registry={registry}
        tokens={tokens}
        crossFilter={crossFilterDimension(doc, v)}
        activeFilter={active}
        onFilter={onFilter}
        wide={spec.wide || WIDE.has(v.visual)}
        stagePaths={stagePaths}
        interpret={publishedContext(shown, resolved.visual)}
        alternates={
          available.length > 1
            ? {
                labels: spec.labels ?? available.map((a) => a.title),
                index,
                onSelect: (i) => setViews((s) => ({ ...s, [spec.id]: i })),
              }
            : undefined
        }
      />
    );
  };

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
      {layout.sections.map((s, i) =>
        s.kpi ? (
          <section key={s.label} aria-label="Headline figures" className="kpi-grid">
            {s.cards.map(card)}
          </section>
        ) : (
          <section key={s.label} aria-labelledby={`${def.slug}-s${i}`} className="page-section">
            <h2 id={`${def.slug}-s${i}`} className="section-label">
              {s.label}
            </h2>
            <div className="grid-cards">{s.cards.map(card)}</div>
          </section>
        ),
      ).flatMap((el, i) => (i === 0 && layout.next ? [el, <Next key="next" links={layout.next} onGo={onGo} />] : [el]))}
      {layout.detail && layout.detail.length > 0 && (
        <details className="more-detail" open={detailOpen} onToggle={(e) => setDetailOpen(e.currentTarget.open)} data-testid="more-detail">
          <summary>
            <span className="section-label">More detail</span>
            <span className="more-detail-list">{layout.detail.map((d) => byKey.get(d.views[0])?.title).filter(Boolean).join(" · ")}</span>
          </summary>
          <div className="grid-cards">{detailOpen && layout.detail.map(card)}</div>
        </details>
      )}
    </div>
  );
}
