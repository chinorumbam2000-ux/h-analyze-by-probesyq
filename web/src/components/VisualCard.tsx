import { Suspense, lazy, useId, useMemo, useState } from "react";
import { buildChart } from "../charts/options";
import type { Cell, DesignTokens, Registry } from "../data/types";
import type { ActiveFilter, ResolvedVisual } from "../lib/filters";
import { MODE_BADGE, MODE_HELP } from "../lib/filters";
import { plottedMetrics, resultsOf } from "../lib/present";
import DataTable from "./DataTable";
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
}

function ModeBadge({ resolved }: { resolved: ResolvedVisual }) {
  if (!resolved.mode) return null;
  const help = resolved.reason ?? MODE_HELP[resolved.mode];
  return (
    <p className={`mode-badge mode-${resolved.mode}`} data-testid="mode-badge" data-mode={resolved.mode}>
      <span className="font-semibold">{MODE_BADGE[resolved.mode]}</span>
      <span className="text-secondary"> · {help}</span>
    </p>
  );
}

export default function VisualCard({ resolved, registry, tokens, crossFilter, activeFilter, onFilter, wide, alternates, cardId, stagePaths }: VisualCardProps) {
  const { visual, highlight } = resolved;
  const id = useId();
  const [view, setView] = useState<"chart" | "table">("chart");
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

  const built = useMemo(
    () => buildChart(visual, { tokens, registry, highlight, metricKey }),
    [visual, tokens, registry, highlight, metricKey],
  );

  const isChart = built !== null;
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
  if (visual.visual === "kpi") body = <Kpi visual={visual} />;
  else if (visual.visual === "table") body = <DataTable visual={visual} />;
  else if (visual.visual === "stage_bar") body = <StageBar visual={visual} tokens={tokens} paths={stagePaths} />;
  else if (built && view === "chart")
    body = (
      <Suspense fallback={<div className="chart-skeleton" style={{ height: built.height }} aria-hidden="true" />}>
        <EChart option={built.option} height={built.height} label={built.summary} onCategoryClick={onCategoryClick} />
      </Suspense>
    );
  else body = <DataTable visual={visual} />;

  return (
    <article
      className={`card ${wide ? "card-wide" : ""} ${visual.visual === "kpi" ? "card-kpi" : ""}`}
      aria-labelledby={`${id}-q`}
      data-visual={visual.key}
      data-card={cardId}
      data-testid="visual-card"
    >
      <header className="card-head">
        <p className="eyebrow">{visual.title}</p>
        <h3 id={`${id}-q`} className="card-question">
          {visual.question}
        </h3>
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
      {(isChart || localChoices.length > 0) && (
        <div className="card-controls">
          {localChoices.length > 0 && view === "chart" && (
            <div role="group" aria-label="Measure shown (this chart only)" className="seg">
              <span className="seg-label">This chart:</span>
              {[...(allowAll ? [{ key: null as string | null, display_name: "All" }] : []), ...localChoices].map((m, i) => (
                <button
                  key={m.key ?? "all"}
                  type="button"
                  aria-pressed={metricKey === m.key || (!allowAll && metricKey === null && i === 0)}
                  onClick={() => setMetricKey(m.key)}
                >
                  {m.display_name.replace(" TAT", "")}
                </button>
              ))}
            </div>
          )}
          {isChart && (
            <div role="group" aria-label="View" className="seg ml-auto">
              <button type="button" aria-pressed={view === "chart"} onClick={() => setView("chart")}>
                Chart
              </button>
              <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>
                Table
              </button>
            </div>
          )}
        </div>
      )}
      <div className="card-body">{body}</div>
      {onCategoryClick && view === "chart" && (
        <p className="hint">Click a category to filter this page by {crossFilter?.replaceAll("_", " ")}.</p>
      )}
      {(built?.footnotes.length || visual.note) && (
        <ul className="footnotes">
          {visual.note && <li className="font-medium">{visual.note}</li>}
          {built?.footnotes.map((f) => <li key={f}>{f}</li>)}
        </ul>
      )}
      <details className="why">
        <summary>Why this chart</summary>
        <p>{visual.why}</p>
        {first?.definition?.known_limitation && <p className="text-secondary">{first.definition.known_limitation}</p>}
      </details>
    </article>
  );
}
