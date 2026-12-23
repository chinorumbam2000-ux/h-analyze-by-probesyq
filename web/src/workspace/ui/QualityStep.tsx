// Step 3, Quality: every source row is accounted for as ready, flagged or excluded, with reasons.
// Flag, explain and account: nothing is silently dropped or "cleaned".
import { fmtCount, plural } from "../format";
import { WORKFLOWS } from "../semantics";
import type { WorkspaceState } from "../store";
import { workspace } from "../store";

const ACTION_TAG = { excluded: "tag-excluded", flagged: "tag-flagged", not_applicable: "tag-counted" } as const;
const ACTION_LABEL = { excluded: "Excluded", flagged: "Flagged", not_applicable: "Not applicable" } as const;

export default function QualityStep({ s }: { s: WorkspaceState }) {
  const model = s.model!;
  const q = model.quality;
  const wf = WORKFLOWS[model.workflow];
  const stale = workspace.stale;
  return (
    <div className="ws-stack" data-testid="ws-quality">
      <section className="card card-wide" aria-labelledby="ws-q-h">
        <h2 id="ws-q-h" className="card-question">
          Data quality review
        </h2>
        <p className="text-secondary">
          Flag, explain and account: every source row is counted once, against {model.primary.label}. Excluded rows are left out of the measures; flagged rows stay
          in and are marked for review.
        </p>
        <dl className="health" data-testid="ws-quality-tiles">
          <div className="health-tile">
            <dt>Source rows</dt>
            <dd className="health-value">{fmtCount(q.sourceRows)}</dd>
          </div>
          <div className="health-tile">
            <dt>Ready</dt>
            <dd className="health-value" data-testid="ws-ready">
              {fmtCount(q.ready)}
            </dd>
            <dd className="health-detail">analysed with no issue</dd>
          </div>
          <div className="health-tile">
            <dt>Flagged</dt>
            <dd className="health-value" data-testid="ws-flagged">
              {fmtCount(q.flagged)}
            </dd>
            <dd className="health-detail">analysed, marked for review</dd>
          </div>
          <div className="health-tile">
            <dt>Excluded</dt>
            <dd className="health-value" data-testid="ws-excluded">
              {fmtCount(q.excluded)}
            </dd>
            <dd className="health-detail">not measurable, with a reason</dd>
          </div>
        </dl>
        <p className="ws-reconcile" data-testid="ws-reconcile">
          {fmtCount(q.sourceRows)} source rows = {fmtCount(q.ready)} ready + {fmtCount(q.flagged)} flagged + {fmtCount(q.excluded)} excluded
          {q.ready + q.flagged + q.excluded === q.sourceRows ? " ✓" : ""}
        </p>
      </section>

      <section className="card card-wide" aria-labelledby="ws-reasons-h">
        <h2 id="ws-reasons-h" className="card-question">
          Reasons
        </h2>
        {q.reasons.length === 0 ? (
          <p>No data-quality issue was found.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table" data-testid="ws-reasons">
              <thead>
                <tr>
                  <th scope="col">Reason</th>
                  <th scope="col">Action</th>
                  <th scope="col">Applies to</th>
                  <th scope="col" className="num">
                    Rows
                  </th>
                </tr>
              </thead>
              <tbody>
                {q.reasons.map((r) => (
                  <tr key={`${r.code}|${r.metric ?? ""}`} data-code={r.code}>
                    <th scope="row">
                      {r.label}
                      <span className="reason-code">
                        Code: <code>{r.code}</code>
                      </span>
                    </th>
                    <td>
                      <span className={`tag ${ACTION_TAG[r.action]}`}>{ACTION_LABEL[r.action]}</span>
                    </td>
                    <td>{r.scope === "row" ? `Whole ${wf.unit}` : (model.metrics.find((m) => m.key === r.metric)?.label ?? "One measure")}</td>
                    <td className="num">{fmtCount(r.rows)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card card-wide" aria-labelledby="ws-measures-h">
        <h2 id="ws-measures-h" className="card-question">
          Measures that can be calculated
        </h2>
        <div className="table-wrap">
          <table className="data-table" data-testid="ws-measures">
            <thead>
              <tr>
                <th scope="col">Measure</th>
                <th scope="col" className="num">
                  Eligible records
                </th>
                <th scope="col" className="num">
                  Flagged
                </th>
                <th scope="col">Not measured</th>
                <th scope="col">Target</th>
              </tr>
            </thead>
            <tbody>
              {model.metrics.map((m) => (
                <tr key={m.key}>
                  <th scope="row">
                    {m.label}
                    {m.primary ? " · primary" : ""}
                  </th>
                  <td className="num">
                    {fmtCount(m.eligible)} of {fmtCount(m.population)}
                  </td>
                  <td className="num">{fmtCount(m.flagged)}</td>
                  <td>{m.exclusions.length ? m.exclusions.map((e) => `${e.label} (${fmtCount(e.rows)})`).join("; ") : "—"}</td>
                  <td>{m.target === null ? "No target configured" : `User-provided target: ${fmtCount(m.target)} min`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint">
          {plural(model.dimensions.filter((d) => !d.derived).length, "category", "categories")} available for grouping
          {model.calendar ? "; calendar trends enabled (real operational dates confirmed)." : "; calendar trends off (dates not confirmed as real operational dates)."}
        </p>
      </section>

      <div className="ws-actions">
        <button type="button" className="btn-reset" onClick={() => workspace.goto("mapping")}>
          Back to mapping
        </button>
        {stale ? (
          <button type="button" className="btn-primary" disabled={!!s.busy} onClick={() => void workspace.confirmMapping()}>
            Re-validate with the changed mapping
          </button>
        ) : (
          <button type="button" className="btn-primary" disabled={!!s.busy || model.primary.eligible === 0} onClick={() => void workspace.buildAnalysis()} data-testid="ws-build">
            {s.analysisBuilt ? "Rebuild analysis" : "Build analysis"}
          </button>
        )}
      </div>
    </div>
  );
}
