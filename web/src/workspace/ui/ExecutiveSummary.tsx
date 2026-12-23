// Executive Summary, executive group table, board-readable data quality and the print-friendly
// executive report of My Analysis (ADR-012). Every figure is read from the dashboard's and the
// summary's results; nothing is computed here.
import { Suspense, lazy, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { buildChart } from "../../charts/options";
import { ReliabilityIndicator } from "../../components/Interpret";
import StageBar from "../../components/StageBar";
import type { Registry, Visual } from "../../data/types";
import { CONTRACT_VERSION } from "../../interpret/contract";
import { isUnspecified } from "../../interpret/engine";
import { qualityLabel } from "../../interpret/language";
import { LEVEL_LABEL, groupReliability } from "../../interpret/reliability";
import type { ExecutiveSummary } from "../../interpret/summary";
import { orderedReasons } from "../../interpret/summary";
import { DECISION_LABEL } from "../../lib/titles";
import type { WorkspaceDashboard } from "../dashboard";
import { fmtCount, fmtShare } from "../format";
import type { WorkspaceModel } from "../model";
import { WORKFLOWS } from "../semantics";

const EChart = lazy(() => import("../../charts/EChart"));

function allVisuals(d: WorkspaceDashboard): Visual[] {
  return d.sections.flatMap((s) => s.cards.flatMap((c) => c.views.map((v) => v.visual)));
}

/** The by-group chart the executive table describes: the dimension of the group-difference finding, else the first. */
function groupVisual(d: WorkspaceDashboard, summary: ExecutiveSummary | null): Visual | undefined {
  const dim = summary?.findings.find((f) => f.kind === "group_difference")?.facts.dimension;
  const all = allVisuals(d).filter((v) => v.key.startsWith("by_"));
  return all.find((v) => v.key === `by_${dim}`) ?? all[0];
}

// ------------------------------------------------------------------------------ group table
export function GroupTable({ visual, summary }: { visual: Visual; summary: ExecutiveSummary }) {
  const r = visual.result!;
  const dim = r.dimensions[0];
  const hasTarget = r.rows.some((row) => row.target?.tat_median_minutes);
  return (
    <div className="table-wrap">
      <table className="data-table exec-table" data-testid="exec-table">
        <caption className="exec-caption">
          {dim.label} groups · median and P90 of {summary.measure} · the same results as the “{visual.title}” chart
        </caption>
        <thead>
          <tr>
            <th scope="col">{dim.label}</th>
            <th scope="col" className="num">
              n
            </th>
            <th scope="col" className="num">
              Median
            </th>
            <th scope="col" className="num">
              P90
            </th>
            {hasTarget && <th scope="col">Target status</th>}
            <th scope="col">Reliability</th>
          </tr>
        </thead>
        <tbody>
          {r.rows.map((row) => {
            const n = row.values.workflow_count?.value ?? 0;
            const t = row.target?.tat_median_minutes;
            const level = groupReliability(n, summary.reliability.level);
            return (
              <tr key={String(row.dimensions[dim.key].value)}>
                <th scope="row">{row.dimensions[dim.key].label}</th>
                <td className="num">{fmtCount(n)}</td>
                <td className="num">{row.values.tat_median_minutes?.display ?? "–"}</td>
                <td className="num">{row.values.tat_p90_minutes?.display ?? "–"}</td>
                {hasTarget && <td>{t?.status ? (t.status === "within_target" ? "Within target" : "Outside target") : "–"}</td>}
                <td>{isUnspecified(row.dimensions[dim.key].value) ? `${LEVEL_LABEL[level]} (not a category)` : LEVEL_LABEL[level]}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">
        † fewer records than the display minimum. Group reliability: Limited below 10 records, Moderate below 30, never higher than the dataset&apos;s level ({summary.reliability.label}).
        {r.truncated ? " Only the 15 largest groups are listed." : ""}
      </p>
    </div>
  );
}

// ------------------------------------------------------------------------------ summary card
/** An executive briefing: one line per finding — its supporting figure, the statement and an action. */
export function ExecutiveSummaryCard({ summary, dashboard }: { summary: ExecutiveSummary; dashboard: WorkspaceDashboard }) {
  const gv = groupVisual(dashboard, summary);
  return (
    <section className="card card-wide exec-summary" aria-labelledby="exec-h" data-testid="exec-summary">
      <div className="exec-head">
        <div>
          <h2 id="exec-h" className="exec-title">
            Executive summary
          </h2>
          <p className="text-secondary exec-scope" data-testid="exec-scope">
            {summary.scope.text}
            {summary.period ? ` Period: ${summary.period.from} to ${summary.period.to}.` : ""}
          </p>
        </div>
        <ReliabilityIndicator reliability={summary.reliability} />
      </div>
      <ol className="brief">
        {summary.findings.map((f) => (
          <li key={f.kind} className="brief-item" data-testid="exec-finding" data-kind={f.kind}>
            <p className="brief-figure">{f.statement.numbers[0]?.display ?? ""}</p>
            <div className="brief-body">
              <p className="brief-topic">{f.heading}</p>
              <p className="brief-text">{f.statement.text}</p>
              <p className="brief-consider">
                <span className={`action-tag action-${f.decision_category}`}>{DECISION_LABEL[f.decision_category]}</span> {f.consideration.text}
              </p>
            </div>
          </li>
        ))}
      </ol>
      {summary.shortfall && <p className="hint">{summary.shortfall}</p>}
      {gv && (
        <details className="exec-more">
          <summary>Groups at a glance</summary>
          <GroupTable visual={gv} summary={summary} />
        </details>
      )}
      <details className="exec-more">
        <summary>Limitations and how findings are selected</summary>
        <ul className="ws-list">
          {summary.limitations.map((l) => (
            <li key={l}>{l}</li>
          ))}
          <li>{summary.rules}</li>
          <li>Statements are produced by fixed, documented rules from the results on this page — no AI language model is used.</li>
        </ul>
      </details>
    </section>
  );
}

// ------------------------------------------------------------------------------ data quality
const ACTION_LABEL = { excluded: "Excluded", flagged: "Flagged for review", not_applicable: "Not applicable" } as const;

/** Executive first: the record accounting and the most material issue; every reason code one click away. */
export function QualitySection({ model }: { model: WorkspaceModel }) {
  const q = model.quality;
  const reasons = orderedReasons(q.reasons);
  const measure = (key: string | null) => (key ? (model.metrics.find((m) => m.key === key)?.label ?? key) : "Whole record");
  const top = reasons.find((r) => r.action !== "not_applicable");
  const tiles = [
    { label: "Analyzed", value: fmtCount(q.ready + q.flagged), detail: `of ${fmtCount(q.sourceRows)} source rows` },
    { label: "Flagged for review", value: fmtCount(q.flagged), detail: "kept in the analysis" },
    { label: "Excluded", value: fmtCount(q.excluded), detail: `from ${model.primary.label}` },
  ];
  return (
    <section aria-labelledby="ws-sec-quality" className="page-section" data-testid="ws-quality-section">
      <h2 id="ws-sec-quality" className="section-label">
        Data quality
      </h2>
      <div className="card card-wide">
        <dl className="health" data-testid="quality-summary">
          {tiles.map((t) => (
            <div key={t.label} className="health-tile">
              <dt>{t.label}</dt>
              <dd className="health-value">{t.value}</dd>
              <dd className="health-detail">{t.detail}</dd>
            </div>
          ))}
          <div className="health-tile">
            <dt>Most material issue</dt>
            <dd className="quality-top">{top ? qualityLabel(top.code, model) : "None found"}</dd>
            <dd className="health-detail">
              {top ? `${fmtCount(top.rows)} rows (${fmtShare(q.sourceRows ? top.rows / q.sourceRows : 0)}) · ${ACTION_LABEL[top.action].toLowerCase()}` : "No data-quality issues were found in this file."}
            </dd>
          </div>
        </dl>
        {reasons.length > 0 && (
          <details className="exec-more" data-testid="quality-detail">
            <summary>Detailed quality findings ({reasons.length})</summary>
            <div className="table-wrap">
              <table className="data-table" data-testid="quality-table">
                <thead>
                  <tr>
                    <th scope="col">Issue</th>
                    <th scope="col">Measure</th>
                    <th scope="col">Handling</th>
                    <th scope="col" className="num">
                      Rows
                    </th>
                    <th scope="col" className="num">
                      Share of rows
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {reasons.map((r) => (
                    <tr key={`${r.code}|${r.metric ?? ""}|${r.action}`}>
                      <th scope="row">{qualityLabel(r.code, model)}</th>
                      <td>{measure(r.metric)}</td>
                      <td>{ACTION_LABEL[r.action]}</td>
                      <td className="num">{fmtCount(r.rows)}</td>
                      <td className="num">{fmtShare(q.sourceRows ? r.rows / q.sourceRows : 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <details className="why">
              <summary>Technical codes</summary>
              <ul className="ws-list" data-testid="quality-codes">
                {reasons.map((r) => (
                  <li key={`${r.code}|${r.metric ?? ""}|${r.action}`}>
                    <code>{r.code}</code>
                    {r.metric ? ` · ${r.metric}` : ""} · {r.action} · {r.scope} level
                  </li>
                ))}
              </ul>
            </details>
          </details>
        )}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------ print view
function PrintChart({ visual, registry }: { visual: Visual; registry: Registry }) {
  const built = useMemo(() => buildChart(visual, { tokens: registry.design_tokens, registry, highlight: null, metricKey: null }), [visual, registry]);
  if (!built) return null;
  return (
    <figure className="print-figure">
      <figcaption>{visual.title}</figcaption>
      <Suspense fallback={<div style={{ height: built.height }} />}>
        <EChart option={{ ...built.option, animation: false }} height={Math.min(built.height, 300)} label={built.summary} />
      </Suspense>
    </figure>
  );
}

export function ExecutivePrint({
  summary,
  dashboard,
  model,
  registry,
  source,
  onClose,
}: {
  summary: ExecutiveSummary;
  dashboard: WorkspaceDashboard;
  model: WorkspaceModel;
  registry: Registry;
  /** "Uploaded CSV file" or "Synthetic sample data": never the file name (it may identify an organisation). */
  source: string;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const id = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const visuals = allVisuals(dashboard);
  const gv = groupVisual(dashboard, summary);
  const stages = visuals.find((v) => v.key === "stages");
  const dist = visuals.find((v) => v.key === "distribution");
  const q = model.quality;
  const considerations = [...new Set(summary.findings.map((f) => f.consideration.text))];
  const wf = WORKFLOWS[model.workflow];
  const heading = title.trim() || `Executive summary · ${wf.label}`;
  return createPortal(
    <div className="print-view" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} data-testid="exec-print-view">
      <div className="print-actions">
        <label htmlFor={`${id}-t`}>Analysis title (optional)</label>
        <input id={`${id}-t`} value={title} maxLength={90} onChange={(e) => setTitle(e.target.value)} placeholder={`Executive summary · ${wf.label}`} data-testid="exec-title" />
        <p className="hint">Do not enter patient or organisation identifiers. The title is kept only in this browser tab.</p>
        <div className="ws-row">
          <button type="button" className="btn-primary" onClick={() => window.print()} data-testid="exec-print-now">
            Print or save as PDF
          </button>
          <button ref={closeRef} type="button" className="btn-reset" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <article className="print-page">
        <header>
          <h1 id={`${id}-h`}>{heading}</h1>
          <p className="print-scope">
            {summary.scope.text}
            {summary.period ? ` Period: ${summary.period.from} to ${summary.period.to}.` : ""} Source: {source}, processed locally in the browser.
          </p>
          <p className="print-scope">Data reliability: {summary.reliability.summary}</p>
        </header>
        <section>
          <h2>Headline figures</h2>
          <dl className="print-kpis">
            {dashboard.kpis.map((k) => (
              <div key={k.key}>
                <dt>{k.label}</dt>
                <dd>{k.cell.display}</dd>
                <dd className="print-detail">{k.detail}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section>
          <h2>Key findings</h2>
          <ol>
            {summary.findings.map((f) => (
              <li key={f.kind}>
                <strong>{f.heading}.</strong> {f.statement.text}
              </li>
            ))}
          </ol>
          {summary.shortfall && <p>{summary.shortfall}</p>}
        </section>
        <section className="print-charts">
          {gv && <PrintChart visual={gv} registry={registry} />}
          {dist && <PrintChart visual={dist} registry={registry} />}
          {stages && (
            <figure className="print-figure">
              <figcaption>{stages.title}</figcaption>
              <StageBar visual={stages} tokens={registry.design_tokens} />
            </figure>
          )}
        </section>
        {gv && (
          <section>
            <h2>Groups at a glance</h2>
            <GroupTable visual={gv} summary={summary} />
          </section>
        )}
        <section>
          <h2>Decision considerations</h2>
          <ul>
            {considerations.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </section>
        <section>
          <h2>Data quality</h2>
          <p>
            {fmtCount(q.sourceRows)} source rows: {fmtCount(q.ready)} ready, {fmtCount(q.flagged)} flagged for review, {fmtCount(q.excluded)} excluded from {model.primary.label}.
          </p>
          <ul>
            {orderedReasons(q.reasons)
              .filter((r) => r.action !== "not_applicable")
              .slice(0, 5)
              .map((r) => (
                <li key={`${r.code}|${r.metric ?? ""}`}>
                  {qualityLabel(r.code, model)}: {fmtCount(r.rows)} rows ({r.action === "excluded" ? "excluded" : "flagged for review"}
                  {r.metric ? ` · ${model.metrics.find((m) => m.key === r.metric)?.label ?? r.metric}` : " · whole record"})
                </li>
              ))}
          </ul>
        </section>
        <section>
          <h2>Limitations</h2>
          <ul>
            {summary.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </section>
        <footer className="print-provenance">
          Prepared with H-Analyze by ProbeSyQ™, Healthcare Data Workspace. Figures computed locally from the uploaded data under statistical contract {CONTRACT_VERSION}; statements produced by fixed, documented rules (no AI language model). {summary.rules} Descriptive operational
          analysis; not clinical advice and not a benchmark. Printed {new Date().toISOString().slice(0, 10)}.
        </footer>
      </article>
    </div>,
    document.body,
  );
}
