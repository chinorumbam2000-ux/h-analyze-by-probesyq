import { useEffect, useRef, useState } from "react";
import { useLoad } from "../data/context";
import type { Manifest, Registry, SlicePage, Visual } from "../data/types";
import FilterBar from "../components/FilterBar";
import { AssuranceIndicator, Tip } from "../components/Interpret";
import { Findings, HealthSummary, PipelineLineage } from "../components/Pipeline";
import VisualCard from "../components/VisualCard";
import { publishedContext } from "../interpret/context";
import type { Interpretation } from "../interpret/engine";
import { interpretVisual } from "../interpret/engine";
import type { ActiveFilter } from "../lib/filters";
import { crossFilterDimension, resolveVisual, slicePath } from "../lib/filters";
import type { CardSpec } from "../lib/layout";
import { LAYOUT, resolveFocus } from "../lib/layout";
import type { PageDef } from "../lib/route";
import { DECISION_LABEL, displayTitle } from "../lib/titles";

const WIDE = new Set(["heatmap", "funnel"]);

/**
 * Page-level notes are reserved for statements without which the page is misread. Everything
 * else (eligible detail rows, illustrative targets, shifted dates, complete paths) is stated
 * where it applies — on the chart, in its details, or in About & technical proof.
 */
const NOTES: Record<string, string[]> = {
  workflow_bottlenecks: ["Stage means are additive; medians are not."],
};

/**
 * Key findings: the interpretation of each chart in this page's main sections, in page order —
 * the same statements its "Interpret" panel shows (one rule set, one data path).
 */
function KeyFindings({ items }: { items: { v: Visual; i: Interpretation }[] }) {
  if (!items.length) return null;
  return (
    <section className="page-section" aria-labelledby="key-findings-h" data-testid="key-findings">
      <div className="section-head">
        <h2 id="key-findings-h" className="section-label">
          Key findings
        </h2>
        <Tip
          label="Rule-based"
          tip="Each finding is the interpretation of the chart named above it, produced by fixed, documented rules from the figures it shows. No AI language model is used. Targets are illustrative, not clinical standards; differences are associations, not evidence of cause."
          className="indicator-quiet"
        />
      </div>
      <ol className="brief">
        {items.map(({ v, i }) => (
          <li key={v.key} className="brief-item" data-testid="key-finding" data-finding-for={v.key}>
            <p className="brief-figure" aria-hidden={i.finding.numbers.length === 0}>
              {i.finding.numbers[0]?.display ?? ""}
            </p>
            <div className="brief-body">
              <p className="brief-topic">{displayTitle(v)}</p>
              <p className="brief-text" data-testid="key-finding-text">
                {i.finding.text}
              </p>
              {i.decision_consideration && (
                <p className="brief-consider">
                  <span className={`action-tag action-${i.decision_category}`}>{DECISION_LABEL[i.decision_category]}</span> {i.decision_consideration.text}
                </p>
              )}
            </div>
          </li>
        ))}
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

export default function Page({ def, filter, focus = null, manifest, registry, onFilter }: PageProps) {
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
  const findings = layout.findings
    ? layout.sections
        .filter((sec) => !sec.kpi)
        .flatMap((sec) => sec.cards.map((c) => byKey.get(c.views[0])))
        .filter((v): v is Visual => !!v)
        .map((v) => {
          const r = resolveVisual(v, active, sliceDoc).visual;
          return { v: r, i: interpretVisual(r, publishedContext(shown, r)) };
        })
        .filter((x): x is { v: Visual; i: Interpretation } => x.i !== null)
        .slice(0, 4)
    : [];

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
        <div className="page-title-row">
          <h1 ref={heading} className="page-title" tabIndex={-1}>
            {def.heading}
          </h1>
          <AssuranceIndicator />
        </div>
        <p className="page-question">{def.question}</p>
        {(NOTES[def.product] ?? []).map((n) => (
          <p key={n} className="page-note" data-testid="page-note">
            {n}
          </p>
        ))}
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
      ).flatMap((el, i) => (i === 0 && layout.findings ? [el, <KeyFindings key="findings" items={findings} />] : [el]))}
      {layout.detail && layout.detail.length > 0 && (
        <details className="more-detail" open={detailOpen} onToggle={(e) => setDetailOpen(e.currentTarget.open)} data-testid="more-detail">
          <summary>
            <span className="section-label">{layout.detailLabel ?? "More detail"}</span>
            <span className="more-detail-list">{layout.detail.map((d) => byKey.get(d.views[0])).filter((v): v is Visual => !!v).map(displayTitle).join(" · ")}</span>
          </summary>
          <div className="grid-cards">{detailOpen && layout.detail.map(card)}</div>
        </details>
      )}
    </div>
  );
}
