// Ask H-Analyze building blocks: the small answer visual and the evidence panel.
// Both render only what the composed answer carries: published evidence displays, sample sizes,
// target statuses and query ids. Bar lengths use the evidence objects' published values; no
// number is derived for display.
import type { Answer, AnswerGroup } from "../ask/compose";
import type { EvidenceObject } from "../ask/types";
import type { DesignTokens, Registry } from "../data/types";
import { STATUS_ICON, categorical, targetName } from "../lib/present";
import { REPO_URL } from "./Panels";

const REFERENCE = /^All records/;

function StatusText({ g }: { g: Pick<AnswerGroup, "status" | "statusLabel"> }) {
  if (!g.status || !g.statusLabel) return null;
  return (
    <span className={`status-text-${g.status} ask-status`}>
      <span aria-hidden="true">{STATUS_ICON[g.status] ?? ""}</span> {g.statusLabel}
    </span>
  );
}

function Bars({ groups }: { groups: AnswerGroup[] }) {
  const unit = groups[0].unit;
  const plotted = groups.filter((g) => g.value !== null && g.unit === unit);
  if (plotted.length < 2) return null;
  const max = unit === "share" ? 1 : Math.max(...plotted.map((g) => g.value!), 0);
  return (
    <ul className="ask-bars" data-testid="ask-visual" data-visual="bars" aria-label="Chart of the figures in this answer">
      {plotted.map((g) => (
        <li key={g.label} className={REFERENCE.test(g.label) ? "is-reference" : undefined}>
          <span className="ask-bar-label">{g.label}</span>
          <span className="ask-bar-track" aria-hidden="true">
            <span className="ask-bar-fill" style={{ width: `${max > 0 ? Math.max(1, (g.value! / max) * 100) : 0}%` }} />
          </span>
          <span className="ask-bar-value">
            {g.display}
            {g.n !== null && g.unit !== "count" && <span className="text-secondary"> · n = {g.n.toLocaleString("en-US")}</span>}
            {g.status && (
              <>
                {" "}
                <StatusText g={g} />
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Stages({ groups, tokens }: { groups: AnswerGroup[]; tokens: DesignTokens }) {
  const parts = groups.filter((g) => g.value !== null);
  if (!parts.length) return null;
  return (
    <figure className="ask-stages" data-testid="ask-visual" data-visual="stages">
      <div className="ask-stage-bar" aria-hidden="true">
        {parts.map((g, i) => (
          <span key={g.label} style={{ flexGrow: g.value!, background: categorical(tokens, i) }} />
        ))}
      </div>
      <figcaption>
        <ul className="ask-stage-legend">
          {parts.map((g, i) => (
            <li key={g.label}>
              <span className="swatch" style={{ background: categorical(tokens, i) }} aria-hidden="true" />
              <span>
                <strong>{g.label}</strong>: {g.display}
              </span>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

function Meter({ groups }: { groups: AnswerGroup[] }) {
  const share = groups.find((g) => g.unit === "share" && g.value !== null);
  if (!share) return null;
  return (
    <figure className="ask-meter" data-testid="ask-visual" data-visual="meter">
      <div className="ask-meter-track" aria-hidden="true">
        <span className="ask-meter-fill" style={{ width: `${Math.min(100, share.value! * 100)}%` }} />
      </div>
      <figcaption>
        <strong>{share.display}</strong> within the {share.targetName ?? "illustrative target"}
        {share.n !== null && <span className="text-secondary"> · n = {share.n.toLocaleString("en-US")}</span>}
      </figcaption>
    </figure>
  );
}

export function AnswerVisual({ answer, tokens }: { answer: Answer; tokens: DesignTokens }) {
  if (!answer.visual || answer.groups.length === 0) return null;
  if (answer.visual === "stages") return <Stages groups={answer.groups} tokens={tokens} />;
  if (answer.visual === "meter") return <Meter groups={answer.groups} />;
  return <Bars groups={answer.groups} />;
}

/** Figures of an answer without a chart (a headline lookup and its companions). */
export function FigureList({ groups }: { groups: AnswerGroup[] }) {
  if (!groups.length) return null;
  return (
    <dl className="ask-figures">
      {groups.map((g) => (
        <div key={g.label}>
          <dt>{g.label}</dt>
          <dd>
            <span className="ask-figure-value">{g.display}</span>
            {g.n !== null && g.unit !== "count" && <span className="text-secondary"> · n = {g.n.toLocaleString("en-US")}</span>}
            {g.status && (
              <>
                {" "}
                <StatusText g={g} />
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ----------------------------------------------------------------------------- evidence
function dimensionText(e: EvidenceObject): string {
  const labels = Object.values(e.dimensions);
  return labels.length ? labels.join(" · ") : e.scope === "total" ? "All groups" : "";
}

function filterText(e: EvidenceObject, registry: Registry): string {
  const f = Object.entries(e.filters);
  if (!f.length) return "All records";
  return f.map(([d, v]) => `${registry.dimensions[d]?.label ?? d} = ${v.join(", ")}`).join("; ");
}

function qualityText(q: EvidenceObject["quality_context"]): string | null {
  if (!q) return null;
  const parts: string[] = [];
  if (q.eligible && q.population) parts.push(`${q.eligible} eligible of ${q.population}`);
  if (q.excluded) parts.push(`${q.excluded} excluded${q.exclusion_rate ? ` (${q.exclusion_rate})` : ""}`);
  if (q.flagged_eligible) parts.push(`flagged: ${q.flagged_eligible}`);
  return parts.length ? parts.join(" · ") : null;
}

function EvidenceItem({ e, registry }: { e: EvidenceObject; registry: Registry }) {
  const dims = dimensionText(e);
  const c = e.comparison;
  return (
    <li className="ev-item" data-testid="evidence-item" data-metric={e.metric}>
      <p className="ev-name">
        {registry.metrics[e.metric]?.display_name ?? e.metric}
        {dims && <span className="text-secondary"> · {dims}</span>}
      </p>
      <p className="ev-value">
        {e.display}
        {c?.target_code && c.status && (
          <>
            {" "}
            <StatusText g={{ status: c.status, statusLabel: c.status_label }} />
            {c.threshold !== null && <span className="text-secondary"> vs {targetName(c)} {c.threshold.toLocaleString("en-US")} min</span>}
          </>
        )}
      </p>
      <dl className="ev-meta">
        <div>
          <dt>Sample</dt>
          <dd>
            n = {e.sample_size.toLocaleString("en-US")}
            {e.stability === "unstable_small_n" && " · below the display minimum, treat as unstable"}
          </dd>
        </div>
        <div>
          <dt>Filter</dt>
          <dd>{filterText(e, registry)}</dd>
        </div>
        <div>
          <dt>Metric key</dt>
          <dd>
            <code>{e.metric}</code>
          </dd>
        </div>
        <div>
          <dt>Source query</dt>
          <dd>
            <code>{e.source_query_id}</code>
          </dd>
        </div>
      </dl>
    </li>
  );
}

export function EvidencePanel({
  answer,
  registry,
  tierLabel,
  headingId,
  level = 2,
  foot = "No SQL was generated and no row-level data was read: answers use the published, disclosure-protected results.",
}: {
  answer: Answer | null;
  registry: Registry;
  tierLabel: string;
  headingId?: string;
  level?: 2 | 3;
  /** Closing note (how answers were produced); the published-results text by default. */
  foot?: string;
}) {
  const H = level === 2 ? "h2" : "h3";
  const Sub = level === 2 ? "h3" : "h4";
  const head = (
    <H id={headingId} className="ev-heading">
      Evidence
    </H>
  );
  if (!answer) {
    return (
      <div className="ev-panel" data-testid="evidence-panel">
        {head}
        <p className="text-secondary">Ask a question to see the evidence behind every number in its answer.</p>
        <p className="ev-tier">
          <span className="tier-badge">{tierLabel}</span>
        </p>
      </div>
    );
  }
  // Group evidence by source result: one data-quality line per result.
  const byQuery = new Map<string, EvidenceObject[]>();
  for (const e of answer.evidence) {
    if (!byQuery.has(e.source_query_id)) byQuery.set(e.source_query_id, []);
    byQuery.get(e.source_query_id)!.push(e);
  }
  const resultLimitations = [...new Set(answer.evidence.flatMap((e) => e.limitations))];
  return (
    <div className="ev-panel" data-testid="evidence-panel" data-answer={answer.id}>
      {head}
      <p className="ev-question">
        <span className="text-secondary">For: </span>
        {answer.question}
      </p>
      <p className="ev-tier">
        <span className="tier-badge" data-testid="evidence-tier">
          {answer.evidence[0]?.data_tier ?? tierLabel}
        </span>
      </p>
      {answer.evidence.length === 0 && answer.metadata.length === 0 && (
        <p className="text-secondary">
          {answer.kind === "answer"
            ? "This answer states no numbers from analytical results."
            : "No analytical result was read for this response."}
        </p>
      )}
      {[...byQuery].map(([qid, items]) => {
        const quality = qualityText(items[0].quality_context);
        return (
          <section key={qid} className="ev-group" aria-label={`Evidence from result ${qid}`}>
            {quality && (
              <p className="ev-quality">
                <span className="font-semibold">Data quality: </span>
                {quality}
              </p>
            )}
            <ol className="ev-list">
              {items.map((e, i) => (
                <EvidenceItem key={`${e.metric}-${i}`} e={e} registry={registry} />
              ))}
            </ol>
          </section>
        );
      })}
      {answer.withheld.length > 0 && (
        <p className="ev-withheld" data-testid="evidence-withheld">
          <span aria-hidden="true">{STATUS_ICON.suppressed ?? "⊘"}</span> Withheld (no evidence object exists): {answer.withheld.join(", ")}
        </p>
      )}
      {answer.metadata.length > 0 && (
        <section className="ev-group">
          <Sub className="ev-sub">Snapshot metadata</Sub>
          <dl className="ev-meta ev-meta-list">
            {answer.metadata.map((m) => (
              <div key={m.label}>
                <dt>{m.label}</dt>
                <dd>
                  {m.value} <span className="text-secondary">({m.source})</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {answer.sources.length > 0 && (
        <section className="ev-group">
          <Sub className="ev-sub">Documentation</Sub>
          <ul className="ev-sources">
            {answer.sources.map((s) => (
              <li key={s}>
                <a href={`${REPO_URL}/blob/main/${s}`} rel="noopener">
                  {s}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {resultLimitations.length > 0 && (
        <details className="ev-details">
          <summary>Limitations of these results ({resultLimitations.length})</summary>
          <ul>
            {resultLimitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </details>
      )}
      <details className="ev-details" data-testid="interpretation-log">
        <summary>How H-Analyze interpreted this question</summary>
        <dl className="ev-meta ev-meta-list">
          {answer.log.map((l) => (
            <div key={l.label}>
              <dt>{l.label}</dt>
              <dd>{l.value}</dd>
            </div>
          ))}
        </dl>
      </details>
      <details className="ev-details" data-testid="answer-steps">
        <summary>How H-Analyze answered</summary>
        <ol>
          {answer.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </details>
      <p className="ev-foot text-secondary">{foot}</p>
    </div>
  );
}
