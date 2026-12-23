// Step 1, Data: choose the workflow, select a file (or a synthetic sample), review the profile.
import { useRef, useState } from "react";
import { LIMITS, mb } from "../ingest";
import type { ColumnProfile, DatasetProfile } from "../profile";
import { formatLabel } from "../mapping";
import type { WorkflowKey } from "../semantics";
import { WORKFLOWS } from "../semantics";
import type { WorkspaceState } from "../store";
import { workspace } from "../store";
import { fmtCount, fmtDateTime, plural } from "../format";

const TYPE_LABEL: Record<string, string> = {
  empty: "Empty",
  timestamp: "Date and time",
  date: "Date only",
  numeric: "Number",
  categorical: "Category",
  identifier: "Identifier",
  text: "Text",
};

/** Preview text: sensitive columns are hidden, identifiers are masked. */
export function maskValue(col: ColumnProfile, v: string | null): string {
  if (v === null) return "—";
  if (col.sensitive) return "Hidden";
  if (col.type === "identifier") return v.length <= 2 ? "••" : `${"•".repeat(Math.min(6, v.length - 2))}${v.slice(-2)}`;
  return v.length > 40 ? `${v.slice(0, 39)}…` : v;
}

function PrivacyPanel() {
  return (
    <aside className="card ws-privacy" aria-labelledby="ws-privacy-h" data-testid="ws-privacy">
      <h2 id="ws-privacy-h" className="card-question">
        Processed locally
      </h2>
      <p>Your selected file remains in this browser session. H-Analyze does not upload it to a server.</p>
      <ul className="ws-list">
        <li>Analysis runs in this tab with DuckDB-Wasm in a Web Worker.</li>
        <li>Nothing is saved: refreshing the page or choosing Clear workspace removes the file, mapping and results.</li>
        <li>Ask H-Analyze answers from approved workspace metrics. No external AI model is used and no SQL is written from your questions.</li>
      </ul>
      <p className="notice ws-phi" data-testid="ws-phi-notice">
        H-Analyze&apos;s public application is intended for analytical evaluation. Do not use identifiable patient information or protected health information unless the
        environment has been appropriately reviewed and approved for that use.
      </p>
    </aside>
  );
}

const CHOICES: { key: WorkflowKey | "unsure"; title: string; text: string }[] = [
  { key: "lab", title: "Laboratory turnaround", text: "Specimens or orders with collection, receipt, result or verification times." },
  { key: "ed", title: "Emergency department flow", text: "Encounters with arrival, triage, provider, disposition or departure times." },
  { key: "unsure", title: "I'm not sure", text: "Select the file first; H-Analyze suggests the closest supported workflow." },
];

function WorkflowChoice({ choice, disabled }: { choice: WorkspaceState["choice"]; disabled: boolean }) {
  return (
    <fieldset className="ws-choices" data-testid="ws-workflow-choice">
      <legend className="ws-step-title">1. Choose a healthcare workflow</legend>
      {CHOICES.map((c) => (
        <label key={c.key} className={`ws-choice ${choice === c.key ? "is-selected" : ""}`}>
          <input type="radio" name="ws-workflow" value={c.key} checked={choice === c.key} disabled={disabled} onChange={() => workspace.chooseWorkflow(c.key)} />
          <span className="ws-choice-title">{c.title}</span>
          <span className="ws-choice-text">{c.text}</span>
        </label>
      ))}
    </fieldset>
  );
}

function FilePicker({ disabled }: { disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const pick = (files: FileList | null) => {
    const f = files?.[0];
    if (f) void workspace.selectFile(f);
  };
  return (
    <section aria-labelledby="ws-file-h" className="ws-file">
      <h2 id="ws-file-h" className="ws-step-title">
        2. Select a file
      </h2>
      <div
        className={`ws-drop ${over ? "is-over" : ""}`}
        data-testid="ws-drop"
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!disabled) pick(e.dataTransfer.files);
        }}
      >
        <p className="ws-drop-title">Drop a CSV, XLSX or Parquet file here</p>
        <button type="button" className="btn-primary" disabled={disabled} onClick={() => input.current?.click()}>
          Choose file
        </button>
        <input
          ref={input}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a CSV, XLSX or Parquet file"
          data-testid="ws-file-input"
          accept=".csv,.xlsx,.parquet,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => {
            pick(e.currentTarget.files);
            e.currentTarget.value = "";
          }}
        />
        <p className="hint">Your file is processed locally in this browser and is not uploaded by H-Analyze.</p>
        <p className="hint">
          CSV or Parquet up to {mb(LIMITS.bytes.csv)}, XLSX up to {mb(LIMITS.bytes.xlsx)}; up to {fmtCount(LIMITS.maxRows)} rows and {LIMITS.maxColumns} columns (best under{" "}
          {fmtCount(LIMITS.recommendedRows)} rows). One row per specimen, order or encounter, with a header row.
        </p>
      </div>
      <div className="ws-samples" data-testid="ws-samples">
        <span className="tag">Synthetic sample data</span>
        <button type="button" className="btn-reset" disabled={disabled} onClick={() => void workspace.loadSample("lab")}>
          Try with synthetic lab data
        </button>
        <button type="button" className="btn-reset" disabled={disabled} onClick={() => void workspace.loadSample("ed")}>
          Try with synthetic ED data
        </button>
      </div>
    </section>
  );
}

function FileFacts({ s }: { s: WorkspaceState }) {
  const f = s.file!;
  return (
    <section className="card" aria-labelledby="ws-facts-h" data-testid="ws-file-facts">
      <div className="ws-row">
        <h2 id="ws-facts-h" className="card-question">
          {f.name}
        </h2>
        {f.synthetic && <span className="tag">Synthetic sample data</span>}
      </div>
      <dl className="ws-facts">
        <div>
          <dt>Type</dt>
          <dd>{f.kind.toUpperCase()}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>{mb(f.size)}</dd>
        </div>
        {f.sheets && (
          <div>
            <dt>
              <label htmlFor="ws-sheet">Worksheet</label>
            </dt>
            <dd>
              <select id="ws-sheet" value={f.sheet ?? ""} disabled={!!s.busy} onChange={(e) => void workspace.selectSheet(e.target.value)} data-testid="ws-sheet">
                {f.sheets.map((sh) => (
                  <option key={sh.name} value={sh.name}>
                    {sh.name} ({fmtCount(Math.max(0, sh.rows - 1))} rows)
                  </option>
                ))}
              </select>
            </dd>
          </div>
        )}
        <div>
          <dt>Rows</dt>
          <dd data-testid="ws-rows">{s.profile ? fmtCount(s.profile.rows) : "…"}</dd>
        </div>
        <div>
          <dt>Columns</dt>
          <dd>{s.profile ? fmtCount(s.profile.columns.length) : "…"}</dd>
        </div>
      </dl>
      {s.profile && s.profile.rows > LIMITS.recommendedRows && (
        <p className="hint" data-testid="ws-large">
          Large file: above {fmtCount(LIMITS.recommendedRows)} rows each step can take up to a minute, and filters several seconds.
        </p>
      )}
    </section>
  );
}

function ProfileView({ p }: { p: DatasetProfile }) {
  const ts = p.columns.filter((c) => !c.sensitive && (c.type === "timestamp" || c.type === "date"));
  const sensitive = p.columns.filter((c) => c.sensitive);
  const cells = p.rows * p.columns.length;
  return (
    <section className="card card-wide" aria-labelledby="ws-profile-h" data-testid="ws-profile">
      <h2 id="ws-profile-h" className="card-question">
        Data profile
      </h2>
      <dl className="health">
        <div className="health-tile">
          <dt>Rows</dt>
          <dd className="health-value">{fmtCount(p.rows)}</dd>
        </div>
        <div className="health-tile">
          <dt>Columns</dt>
          <dd className="health-value">{fmtCount(p.columns.length)}</dd>
        </div>
        <div className="health-tile">
          <dt>Timestamp columns</dt>
          <dd className="health-value">{fmtCount(ts.length)}</dd>
        </div>
        <div className="health-tile">
          <dt>Missing cells</dt>
          <dd className="health-value">{cells ? `${((100 * p.missingCells) / cells).toFixed(1)}%` : "—"}</dd>
        </div>
        <div className="health-tile">
          <dt>Exact duplicate rows</dt>
          <dd className="health-value">{fmtCount(p.duplicateRows)}</dd>
        </div>
      </dl>
      {sensitive.length > 0 && (
        <div className="notice" role="note" data-testid="ws-sensitive">
          <p className="font-semibold">Possible personal information detected</p>
          <p>
            {sensitive.map((c) => `“${c.name}” (${c.sensitive})`).join(", ")} {sensitive.length === 1 ? "looks" : "look"} like personal information.{" "}
            {sensitive.length === 1 ? "It is" : "They are"} hidden in previews and excluded from analysis, charts, tooltips and Ask H-Analyze. Detection uses column names and
            value patterns and is not guaranteed: remove identifying fields before using a file here.
          </p>
        </div>
      )}
      <h3 className="ws-sub">Preview (first {p.preview.length} rows; identifiers masked)</h3>
      <div className="table-wrap">
        <table className="data-table ws-preview" data-testid="ws-preview">
          <thead>
            <tr>
              {p.columns.map((c) => (
                <th key={c.index} scope="col">
                  {c.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {p.preview.map((row, r) => (
              <tr key={r}>
                {p.columns.map((c) => (
                  <td key={c.index} className={c.sensitive ? "ws-masked" : undefined}>
                    {maskValue(c, row[c.index] ?? null)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="why">
        <summary>Column profile ({p.columns.length} columns)</summary>
        <div className="table-wrap">
          <table className="data-table" data-testid="ws-columns">
            <thead>
              <tr>
                <th scope="col">Column</th>
                <th scope="col">Detected type</th>
                <th scope="col" className="num">
                  Filled
                </th>
                <th scope="col" className="num">
                  Distinct
                </th>
                <th scope="col">Timestamp format and range</th>
              </tr>
            </thead>
            <tbody>
              {p.columns.map((c) => (
                <tr key={c.index}>
                  <th scope="row">{c.name}</th>
                  <td>{c.sensitive ? `Possible personal information (${c.sensitive})` : TYPE_LABEL[c.type]}</td>
                  <td className="num">{(100 * (1 - c.nullPct)).toFixed(1)}%</td>
                  <td className="num">{c.sensitive ? "—" : fmtCount(c.distinct)}</td>
                  <td>
                    {c.timestamp && !c.sensitive && (c.type === "timestamp" || c.type === "date")
                      ? `${c.timestamp.dateOrderAmbiguous ? "Month-first or day-first (you choose)" : formatLabel(c.timestamp.format)} · ${fmtDateTime(c.timestamp.min)} to ${fmtDateTime(c.timestamp.max)}`
                      : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function Requirements() {
  return (
    <ul className="ws-list">
      <li>One row per laboratory specimen or order, or per ED encounter.</li>
      <li>An identifier column (specimen, order or encounter ID).</li>
      <li>At least two workflow timestamps, such as collection and result times, or arrival and departure times.</li>
      <li>Optional categories such as test, priority, department, acuity or disposition.</li>
    </ul>
  );
}

function Fit({ s }: { s: WorkspaceState }) {
  const a = s.assessment!;
  const p = s.profile!;
  if (a.unsupported) {
    return (
      <section className="card card-wide ws-guard" role="alert" data-testid="ws-guard">
        <h2 className="card-question">H-Analyze could not identify enough healthcare workflow fields to build a supported analysis.</h2>
        <p>
          This file has {plural(a.timestampColumns, "readable timestamp column")}. The Healthcare Data Workspace measures laboratory turnaround and emergency department flow, which
          needs:
        </p>
        <Requirements />
      </section>
    );
  }
  if (a.unrecognized && !s.manual) {
    return (
      <section className="card card-wide ws-guard" role="alert" data-testid="ws-guard">
        <h2 className="card-question">H-Analyze could not identify enough healthcare workflow fields to build a supported analysis.</h2>
        <p>No column name matched a laboratory or ED workflow field. A supported file needs:</p>
        <Requirements />
        <p>If the columns hold healthcare workflow data under other names, you can map them yourself.</p>
        <div className="ws-actions">
          <button type="button" className="btn-reset" onClick={() => workspace.mapManually()}>
            Map fields manually
          </button>
        </div>
      </section>
    );
  }
  const fits = Object.fromEntries(a.fits.map((f) => [f.workflow, f]));
  return (
    <section className="card card-wide" aria-labelledby="ws-fit-h" data-testid="ws-fit">
      <h2 id="ws-fit-h" className="card-question">
        Workflow
      </h2>
      {s.choice === "unsure" && !s.workflow ? (
        <p data-testid="ws-suggested">
          {a.suggested
            ? `This file looks most like ${WORKFLOWS[a.suggested].label} data (matched: ${fits[a.suggested].matched.slice(0, 5).join(", ")}). Confirm the workflow to continue.`
            : "The columns do not clearly fit one workflow. Choose the workflow that describes this file."}
        </p>
      ) : (
        <p>
          Analysing as <strong>{WORKFLOWS[s.workflow!].label}</strong>
          {fits[s.workflow!]?.matched.length ? ` (recognised: ${fits[s.workflow!].matched.slice(0, 5).join(", ")})` : ""}.
        </p>
      )}
      <div className="ws-actions">
        <div className="seg" role="group" aria-label="Workflow">
          {(["lab", "ed"] as WorkflowKey[]).map((w) => (
            <button key={w} type="button" aria-pressed={s.workflow === w} onClick={() => workspace.confirmWorkflow(w)}>
              {WORKFLOWS[w].label}
              {a.suggested === w && s.choice === "unsure" ? " (suggested)" : ""}
            </button>
          ))}
        </div>
        <button type="button" className="btn-primary" disabled={!s.workflow || !s.suggestions || p.rows === 0} onClick={() => workspace.startMapping()} data-testid="ws-to-mapping">
          Continue to mapping
        </button>
      </div>
    </section>
  );
}

export default function DataStep({ s }: { s: WorkspaceState }) {
  const busy = !!s.busy;
  if (!s.file) {
    return (
      <div className="ws-start">
        <div className="ws-start-main">
          <WorkflowChoice choice={s.choice} disabled={busy} />
          <FilePicker disabled={busy} />
        </div>
        <PrivacyPanel />
      </div>
    );
  }
  return (
    <div className="ws-stack">
      <div className="ws-start">
        <div className="ws-start-main">
          <FileFacts s={s} />
          {s.profile && s.assessment && <Fit s={s} />}
        </div>
        <PrivacyPanel />
      </div>
      {s.profile && <ProfileView p={s.profile} />}
      <FilePickerCompact disabled={busy} />
    </div>
  );
}

function FilePickerCompact({ disabled }: { disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="ws-actions">
      <button type="button" className="btn-reset" disabled={disabled} onClick={() => input.current?.click()}>
        Choose a different file
      </button>
      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose a different file"
        accept=".csv,.xlsx,.parquet"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          if (f) void workspace.selectFile(f);
          e.currentTarget.value = "";
        }}
      />
    </div>
  );
}
