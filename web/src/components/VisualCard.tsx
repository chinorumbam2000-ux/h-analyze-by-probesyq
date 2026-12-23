// A board-facing chart card: title, one-line subtitle, the visual, and only the notes that change
// how it is read. "Interpret" is the one visible action; viewing the data table, choosing the
// measure shown and the chart's details and limitations sit in a small "•••" menu. Every figure
// is the governed result exactly as before — this component only decides what is shown.
import { Suspense, lazy, useId, useMemo, useState } from "react";
import { buildChart } from "../charts/options";
import type { Cell, DesignTokens, Registry } from "../data/types";
import type { ActiveFilter, ResolvedVisual } from "../lib/filters";
import { MODE_BADGE, MODE_HELP } from "../lib/filters";
import { isVerified, useAssurance } from "../interpret/assurance";
import type { InterpretContext } from "../interpret/engine";
import { interpretVisual } from "../interpret/engine";
import { plottedMetrics, resultsOf, subtitleFor } from "../lib/present";
import { displayTitle } from "../lib/titles";
import type { MenuGroup } from "./CardMenu";
import CardMenu from "./CardMenu";
import DataTable from "./DataTable";
import { InterpretPanel, ReliabilityIndicator, Tip } from "./Interpret";
import Kpi from "./Kpi";
import StageBar from "./StageBar";

const EChart = lazy(() => import("../charts/EChart"));

export interface VisualCardProps {
  resolved: ResolvedVisual;
  registry: Registry;
  tokens: DesignTokens;
  /** Page filter dimension this chart can set by clicking a category (cross-filter). */
  crossFilter: string | null;
  activeFilter: ActiveFilter | null;
  onFilter: (f: ActiveFilter | null) => void;
  wide?: boolean;
  /** Alternate views of the same question (a toggle in the card); `resolved` is the selected one. */
  alternates?: { labels: string[]; index: number; onSelect: (i: number) => void };
  /** Layout card id (data-card). */
  cardId?: string;
  /** Complete-path n for stage views that do not carry it. */
  stagePaths?: Cell;
  /** Interpretation context (ADR-012); without it the card offers no interpretation. */
  interpret?: InterpretContext | null;
  /** Card title shown instead of the governed visual title (workspace cards pass none). */
  title?: string;
}

/** Chart notes that change how the chart is read stay visible; the rest move to Details. */
const MATERIAL_NOTE = /^Box/;

/**
 * Shown only while a page filter is active, and only as loud as it needs to be: "Filtered",
 * "Highlighted" and "Not applicable" as a small label; "Not filtered" as quiet text, so a
 * whole-sample figure is never mistaken for a filtered one. The explanation is a tooltip.
 */
function ModeBadge({ resolved }: { resolved: ResolvedVisual }) {
  if (!resolved.mode) return null;
  const help = resolved.reason ?? MODE_HELP[resolved.mode];
  const quiet = resolved.mode === "fixed" || resolved.mode === "not_sliced";
  return (
    <p className={`mode-badge mode-${resolved.mode} ${quiet ? "is-quiet" : ""}`} data-testid="mode-badge" data-mode={resolved.mode}>
      <Tip label={MODE_BADGE[resolved.mode]} tip={help} className="mode-tip" />
    </p>
  );
}

export default function VisualCard({ resolved, registry, tokens, crossFilter, activeFilter, onFilter, wide, alternates, cardId, stagePaths, interpret, title }: VisualCardProps) {
  const { visual, highlight } = resolved;
  const id = useId();
  const assurance = useAssurance();
  const [view, setView] = useState<"chart" | "table">("chart");
  const [explain, setExplain] = useState(false);
  const [details, setDetails] = useState(false);
  // The interpretation reads the same result object this card draws (no other data path).
  const interp = useMemo(() => (interpret ? interpretVisual(visual, interpret) : null), [visual, interpret]);
  const [metricKey, setMetricKey] = useState<string | null>(null);
  // A measure chosen for one view does not carry over to an alternate view.
  const [shownKey, setShownKey] = useState(visual.key);
  if (shownKey !== visual.key) {
    setShownKey(visual.key);
    setMetricKey(null);
  }
  const first = resultsOf(visual)[0];
  const plotted = first ? plottedMetrics(first) : [];
  const localChoices = ["column", "horizontal_bar"].includes(visual.visual) && plotted.length > 1 ? plotted : [];
  // With one bar per definition, "All" would mean the first measure: offer the measures only.
  const allowAll = !(visual.series && (first?.request.dimensions ?? []).length === 1);
  const isKpi = visual.visual === "kpi";

  const built = useMemo(
    () => buildChart(visual, { tokens, registry, highlight, metricKey }),
    [visual, tokens, registry, highlight, metricKey],
  );

  const isChart = built !== null;
  const canTable = isChart;
  const onCategoryClick =
    crossFilter && built?.categories && built.categories.dimension === crossFilter
      ? (i: number) => {
          const value = built.categories!.values[i];
          if (value === undefined) return;
          const same = activeFilter?.dimension === crossFilter && activeFilter.value === value;
          onFilter(same ? null : { dimension: crossFilter, value });
        }
      : undefined;

  let body;
  if (isKpi) body = <Kpi visual={visual} />;
  else if (view === "table" && canTable) body = <DataTable visual={visual} />;
  else if (visual.visual === "table") body = <DataTable visual={visual} />;
  else if (visual.visual === "stage_bar") body = <StageBar visual={visual} tokens={tokens} paths={stagePaths} />;
  else if (built)
    body = (
      <Suspense fallback={<div className="chart-skeleton" style={{ height: built.height }} aria-hidden="true" />}>
        <EChart option={built.option} height={built.height} label={built.summary} onCategoryClick={onCategoryClick} />
      </Suspense>
    );
  else body = <DataTable visual={visual} />;

  const notes = built?.footnotes ?? [];
  const visibleNotes = [...(visual.note ? [visual.note] : []), ...notes.filter((n) => MATERIAL_NOTE.test(n))];
  const technicalNotes = notes.filter((n) => !MATERIAL_NOTE.test(n));
  const limitation = first?.definition?.known_limitation;
  const verified = isVerified(assurance, first);

  const groups: MenuGroup[] = [];
  if (canTable) {
    groups.push({
      items: [
        {
          label: view === "chart" ? "View data" : "View chart",
          onSelect: () => setView((v) => (v === "chart" ? "table" : "chart")),
          testId: "view-data",
        },
      ],
    });
  }
  if (localChoices.length > 0 && view === "chart") {
    const opts = [...(allowAll ? [{ key: null as string | null, display_name: "All measures" }] : []), ...localChoices];
    groups.push({
      label: "Measure shown",
      items: opts.map((m, i) => ({
        label: m.display_name.replace(" TAT", ""),
        checked: metricKey === m.key || (!allowAll && metricKey === null && i === 0),
        onSelect: () => setMetricKey(m.key),
      })),
    });
  }
  groups.push({ items: [{ label: details ? "Hide details" : "Details and limitations", onSelect: () => setDetails((d) => !d), testId: "view-details" }] });

  const heading = title ?? displayTitle(visual);
  const subtitle = !isKpi && interpret ? subtitleFor(visual, interpret.unitPlural, interpret.targetName) : null;
  const reliability = !isKpi && interpret ? interpret.reliability : null;

  return (
    <article
      className={`card ${wide ? "card-wide" : ""} ${isKpi ? "card-kpi" : ""}`}
      aria-labelledby={`${id}-q`}
      data-visual={visual.key}
      data-card={cardId}
      data-testid="visual-card"
    >
      <header className="card-head">
        <div className="card-title-row">
          <h3 id={`${id}-q`} className={isKpi ? "kpi-label" : "card-title"}>
            {heading}
          </h3>
          <div className="card-actions">
            {interp && (
              <button
                type="button"
                className="btn-interpret"
                aria-label="Interpret this chart"
                aria-expanded={explain}
                aria-controls={`${id}-interp`}
                onClick={() => setExplain((x) => !x)}
                data-testid="interpret-btn"
              >
                Interpret
              </button>
            )}
            {!isKpi && <CardMenu label={`More options: ${heading}`} groups={groups} testId="card-menu" />}
          </div>
        </div>
        {(subtitle || reliability) && (
          <div className="card-meta">
            {subtitle && (
              <p className="card-subtitle" data-testid="card-subtitle">
                {subtitle}
              </p>
            )}
            <ReliabilityIndicator reliability={reliability} />
          </div>
        )}
      </header>
      <ModeBadge resolved={resolved} />
      {alternates && (
        <div role="group" aria-label={`Show: ${alternates.labels.join(" or ")}`} className="seg seg-views" data-testid="view-toggle">
          {alternates.labels.map((label, i) => (
            <button key={label} type="button" aria-pressed={alternates.index === i} onClick={() => alternates.onSelect(i)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {interp && explain && <InterpretPanel interp={interp} id={`${id}-interp`} onClose={() => setExplain(false)} />}
      {view === "table" && canTable && (
        <p className="card-viewing">
          Data table ·{" "}
          <button type="button" className="btn-link" onClick={() => setView("chart")}>
            Show chart
          </button>
        </p>
      )}
      <div className="card-body">{body}</div>
      {visibleNotes.length > 0 && (
        <ul className="footnotes">
          {visibleNotes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {details && (
        <section className="card-details" aria-label={`Details: ${heading}`} data-testid="card-details">
          <p>
            <span className="font-semibold">Question:</span> {visual.question}
          </p>
          {visual.why && (
            <p>
              <span className="font-semibold">Why this view:</span> {visual.why}
            </p>
          )}
          {limitation && (
            <p>
              <span className="font-semibold">Limitation:</span> {limitation}
            </p>
          )}
          {technicalNotes.length > 0 && (
            <ul>
              {technicalNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {verified && <p>Calculation covered by the cross-engine analytical assurance tests.</p>}
        </section>
      )}
    </article>
  );
}
