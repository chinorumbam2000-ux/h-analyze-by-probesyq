// Step 4, My Analysis: the generated dashboard over the uploaded data. Every figure comes from
// the workspace metric registry, computed locally from detail records (no median of medians).
import { useMemo, useState } from "react";
import CardMenu from "../../components/CardMenu";
import { FILTER_TIP, FilterChip } from "../../components/FilterBar";
import { AssuranceIndicator } from "../../components/Interpret";
import { StatusChip } from "../../components/Kpi";
import VisualCard from "../../components/VisualCard";
import type { Registry } from "../../data/types";
import { workspaceContext } from "../../interpret/context";
import type { InterpretContext } from "../../interpret/engine";
import { workspaceRegistry } from "../analytics";
import type { DashCard, KpiTile } from "../dashboard";
import { fmtCount } from "../format";
import type { WorkflowKey } from "../semantics";
import type { WorkspaceState } from "../store";
import { workspace } from "../store";
import { ExecutivePrint, ExecutiveSummaryCard, QualitySection } from "./ExecutiveSummary";

/** Board-facing analysis titles (presentation copy). */
const ANALYSIS_TITLE: Record<WorkflowKey, string> = {
  lab: "Laboratory Turnaround-Time Performance",
  ed: "Emergency Department Flow Performance",
};

function Tile({ k }: { k: KpiTile }) {
  return (
    <div className="card card-kpi kpi-tile" data-testid="ws-kpi" data-kpi={k.key}>
      <p className="kpi-label">{k.label}</p>
      <p className="kpi-value">{k.cell.display}</p>
      {k.status && <StatusChip status={k.status.status} label={k.status.label} threshold={k.status.threshold} name="user-provided target" />}
      <p className="kpi-context">{k.detail}</p>
    </div>
  );
}

function Card({ card, registry, s, interpret }: { card: DashCard; registry: Registry; s: WorkspaceState; interpret: InterpretContext | null }) {
  const [index, setIndex] = useState(0);
  const i = Math.min(index, card.views.length - 1);
  const resolved = card.views[i];
  const dim = resolved.visual.result?.request.dimensions?.[0] ?? null;
  return (
    <VisualCard
      cardId={card.id}
      resolved={resolved}
      registry={registry}
      tokens={registry.design_tokens}
      crossFilter={card.clickToFilter ? dim : null}
      activeFilter={s.filter}
      onFilter={(f) => workspace.setFilter(f)}
      wide={card.wide}
      interpret={interpret}
      alternates={card.views.length > 1 ? { labels: card.labels ?? card.views.map((v) => v.visual.title), index: i, onSelect: setIndex } : undefined}
    />
  );
}

export default function AnalysisStep({ s, baseRegistry, onAsk }: { s: WorkspaceState; baseRegistry: Registry; onAsk: () => void }) {
  const model = s.model!;
  const d = s.dashboard;
  const registry = useMemo(() => workspaceRegistry(baseRegistry, model), [baseRegistry, model]);
  const metric = model.metrics.find((m) => m.key === s.metricKey) ?? model.primary;
  const dims = model.dimensions.filter((x) => !x.derived && metric.allowedDimensions.includes(x.key) && x.values.length >= 2);
  const [filterDim, setFilterDim] = useState<string>(s.filter?.dimension ?? dims[0]?.key ?? "");
  const activeDim = dims.find((x) => x.key === (s.filter?.dimension ?? filterDim)) ?? dims[0];
  const q = model.quality;
  const source = s.file?.synthetic ? "Synthetic sample data" : s.file?.name;
  const filterLabel = s.filter ? `${activeDim?.label ?? s.filter.dimension}: ${activeDim?.values.find((v) => v.value === s.filter!.value)?.label ?? s.filter.value}` : null;
  const [printing, setPrinting] = useState(false);
  // One interpretation context per dashboard: the KPI row of the same measure and filter.
  const interpret = useMemo(() => (d ? workspaceContext(d, model) : null), [d, model]);
  const main = d ? d.sections.filter((sec) => sec.id !== "detail") : [];
  const detail = d?.sections.find((sec) => sec.id === "detail");
  const printSource = s.file?.synthetic ? "synthetic sample data" : `an uploaded ${s.file?.kind.toUpperCase() ?? ""} file`;

  return (
    <div className="ws-stack" data-testid="ws-analysis">
      <section className="ws-analysis-head" aria-labelledby="ws-an-h">
        <div className="ws-an-row">
          <div>
            <div className="page-title-row">
              <h2 id="ws-an-h" className="ws-an-title">
                My Analysis · {ANALYSIS_TITLE[model.workflow]}
              </h2>
              <AssuranceIndicator />
            </div>
            <p className="ws-meta" data-testid="ws-meta">
              {fmtCount(q.sourceRows)} records · {fmtCount(q.ready + q.flagged)} analyzed · {fmtCount(q.flagged)} flagged · {fmtCount(q.excluded)} excluded
            </p>
          </div>
          <div className="ws-an-actions" data-testid="ws-analysis-actions">
            <button type="button" className="btn-primary" onClick={onAsk} data-testid="ws-ask">
              Ask H-Analyze <span aria-hidden="true">→</span>
            </button>
            <CardMenu
              label="Export"
              buttonText="Export"
              buttonClass="btn-reset btn-menu"
              testId="ws-export"
              groups={[
                {
                  label: "Aggregates and mapping only, never source rows",
                  items: [
                    ...(d && s.summary ? [{ label: "Executive summary (print or PDF)", onSelect: () => setPrinting(true), testId: "exec-print" }] : []),
                    { label: "Analysis summary (CSV)", onSelect: () => void workspace.downloadSummary("csv"), testId: "export-csv" },
                    { label: "Analysis summary (JSON)", onSelect: () => void workspace.downloadSummary("json"), testId: "export-json" },
                    { label: "Mapping configuration", onSelect: () => workspace.downloadMapping(), testId: "export-mapping" },
                  ],
                },
              ]}
            />
          </div>
        </div>
      </section>

      <div className="filter-bar" data-testid="ws-controls">
        <div className="filter-row">
          <div className="filter-field">
            <label htmlFor="ws-metric">Measure</label>
            <select id="ws-metric" value={metric.key} onChange={(e) => workspace.setMetric(e.target.value)} data-testid="ws-metric">
              {model.metrics.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          {dims.length > 0 && activeDim && (
            <>
              <div className="filter-field">
                <label htmlFor="ws-fdim">Filter by</label>
                <select
                  id="ws-fdim"
                  value={activeDim.key}
                  onChange={(e) => {
                    setFilterDim(e.target.value);
                    if (s.filter) workspace.setFilter(null);
                  }}
                >
                  {dims.map((x) => (
                    <option key={x.key} value={x.key}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="filter-field">
                <label htmlFor="ws-fval">{activeDim.label}</label>
                <select
                  id="ws-fval"
                  value={s.filter?.dimension === activeDim.key ? s.filter.value : ""}
                  onChange={(e) => workspace.setFilter(e.target.value ? { dimension: activeDim.key, value: e.target.value } : null)}
                  data-testid="ws-filter-value"
                >
                  <option value="">All</option>
                  {activeDim.values.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label} ({fmtCount(v.n)})
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
          <p className="filter-status" role="status" aria-live="polite">
            {s.dashboardBusy ? (
              "Building analytics…"
            ) : filterLabel ? (
              <FilterChip label={filterLabel} onClear={() => workspace.setFilter(null)} />
            ) : dims.length > 0 ? (
              <span className="filter-tip">{FILTER_TIP}</span>
            ) : null}
          </p>
        </div>
      </div>

      {d && s.summary && <ExecutiveSummaryCard summary={s.summary} dashboard={d} />}
      {d && (
        <>
          <section aria-label="Headline figures" className="kpi-grid" data-testid="ws-kpis">
            {d.kpis.map((k) => (
              <Tile key={k.key} k={k} />
            ))}
          </section>
          {main.map((sec) => (
            <section key={sec.id} aria-labelledby={`ws-sec-${sec.id}`} className="page-section">
              <h2 id={`ws-sec-${sec.id}`} className="section-label">
                {sec.label}
              </h2>
              <div className="grid-cards">
                {sec.cards.map((c) => (
                  <Card key={`${c.id}|${metric.key}`} card={c} registry={registry} s={s} interpret={interpret} />
                ))}
              </div>
            </section>
          ))}
        </>
      )}

      <QualitySection model={model} />

      {detail && (
        <details className="more-detail" data-testid="ws-detail">
          <summary>
            <span className="section-label">{detail.label}</span>
            <span className="more-detail-list">Records, median, mean, P90, minimum and maximum for every group</span>
          </summary>
          <div className="grid-cards">
            {detail.cards.map((c) => (
              <Card key={`${c.id}|${metric.key}`} card={c} registry={registry} s={s} interpret={interpret} />
            ))}
          </div>
        </details>
      )}

      <details className="more-detail" data-testid="ws-method">
        <summary>
          <span className="section-label">Analysis details</span>
          <span className="more-detail-list">Source, population, target and limitations of this analysis</span>
        </summary>
        <div className="card card-wide">
          <ul className="ws-list">
            <li>
              Source: {source}
              {s.file?.sheet ? `, worksheet “${s.file.sheet}”` : ""}.
            </li>
            <li>
              {metric.label}: {metric.eligibleLabel}. {fmtCount(metric.eligible)} of {fmtCount(metric.population)} records are measured.
            </li>
            <li>{metric.target === null ? "No target was entered." : `User-provided target: ${fmtCount(metric.target)} min (entered by you; not a benchmark).`}</li>
            <li>{model.calendar ? "Dates were confirmed as real calendar dates, so the period is shown." : "Dates were not confirmed as real calendar dates, so no period or calendar view is shown."}</li>
            {metric.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      </details>

      {printing && d && s.summary && (
        <ExecutivePrint summary={s.summary} dashboard={d} model={model} registry={registry} source={printSource} onClose={() => setPrinting(false)} />
      )}
    </div>
  );
}
