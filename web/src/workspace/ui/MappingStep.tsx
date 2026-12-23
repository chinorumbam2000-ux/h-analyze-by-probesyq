// Step 2, Mapping: what each column means in the healthcare workflow. Suggestions are never
// applied silently where a timestamp could mean several events: the user says what it represents.
import { useRef } from "react";
import type { CalendarAnswer, MappingState } from "../mapping";
import { blocking, deriveMetrics, mappedRoles, validateMapping } from "../mapping";
import { DATE_ORDER_PAIRS, TS_FORMATS } from "../profile";
import type { RoleDef } from "../semantics";
import { WORKFLOWS, roleOf } from "../semantics";
import type { WorkspaceState } from "../store";
import { workspace } from "../store";

const KIND_LABEL: Record<RoleDef["kind"], string> = { identifier: "Identifiers", dimension: "Categories", timestamp: "Workflow timestamps" };
const CONF_LABEL = { high: "High", medium: "Medium", low: "Low" };

function patch(fn: (m: MappingState) => Partial<MappingState>) {
  workspace.updateMapping((m) => ({ ...m, ...fn(m) }));
}

function assign(i: number, role: string | null, confirmed: boolean) {
  patch((m) => {
    const a = [...m.assign];
    const c = [...m.confirmed];
    a[i] = role;
    c[i] = confirmed;
    return { assign: a, confirmed: c };
  });
}

function formatOptions(pair: string[] | null): { key: string; label: string }[] {
  const keys = pair ?? DATE_ORDER_PAIRS[0];
  return TS_FORMATS.filter((f) => keys.includes(f.key)).map((f) => ({ key: f.key, label: f.label }));
}

export default function MappingStep({ s }: { s: WorkspaceState }) {
  const m = s.mapping!;
  const p = s.profile!;
  const wf = WORKFLOWS[m.workflow];
  const issues = validateMapping(m, p);
  const blocked = blocking(issues);
  const importer = useRef<HTMLInputElement>(null);
  const metrics = deriveMetrics(m.workflow, mappedRoles(m, "timestamp").map((r) => r.key));
  const groups = (["identifier", "dimension", "timestamp"] as const).map((k) => ({ kind: k, roles: wf.roles.filter((r) => r.kind === k) }));
  const ambiguous = p.columns.filter((c) => m.ambiguous[c.index] && !c.sensitive);
  const dateOrder = p.columns.filter((c) => {
    const r = m.assign[c.index];
    return r && roleOf(m.workflow, r)?.kind === "timestamp" && c.timestamp?.dateOrderAmbiguous;
  });
  const errors = issues.filter((i) => i.level === "error");
  const notes = issues.filter((i) => i.level !== "error");

  return (
    <div className="ws-stack" data-testid="ws-mapping">
      <section className="card card-wide" aria-labelledby="ws-map-h">
        <div className="ws-row">
          <h2 id="ws-map-h" className="card-question">
            Semantic mapping · {wf.label}
          </h2>
          <span className="text-secondary">One row = {wf.grain}</span>
        </div>
        <p className="text-secondary">
          Check the suggested meaning of each column. Columns marked Not used stay out of the analysis. Mapping uses column names and detected types only.
        </p>
        <div className="table-wrap">
          <table className="data-table ws-map-table">
            <thead>
              <tr>
                <th scope="col">Dataset column</th>
                <th scope="col">Suggested meaning</th>
                <th scope="col">Confidence</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {p.columns.map((c) => {
                const sug = s.suggestions?.[c.index];
                const role = m.assign[c.index];
                const mine = (role ?? null) !== (sug?.role ?? null) || m.confirmed[c.index];
                return (
                  <tr key={c.index} data-testid="ws-map-row" data-column={c.name}>
                    <th scope="row">{c.name}</th>
                    <td>
                      {c.sensitive ? (
                        <span className="tag tag-excluded" title="Possible personal information: excluded from analysis">
                          Excluded: possible {c.sensitive}
                        </span>
                      ) : (
                        <select
                          aria-label={`Meaning of column ${c.name}`}
                          value={role ?? ""}
                          onChange={(e) => assign(c.index, e.target.value || null, !!e.target.value && !!m.ambiguous[c.index])}
                        >
                          <option value="">Not used</option>
                          {groups.map((g) => (
                            <optgroup key={g.kind} label={KIND_LABEL[g.kind]}>
                              {g.roles.map((r) => (
                                <option key={r.key} value={r.key}>
                                  {r.label}
                                  {r.required ? " (required)" : ""}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>{c.sensitive ? "—" : mine ? "Your choice" : sug?.confidence ? CONF_LABEL[sug.confidence] : "—"}</td>
                    <td className="ws-why">{c.sensitive ? "Hidden and never analysed." : sug?.reason ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {ambiguous.map((c) => (
        <fieldset key={c.index} className="card card-wide ws-question" data-testid="ws-ambiguous" data-column={c.name}>
          <legend className="card-question">What does this timestamp represent? “{c.name}”</legend>
          <p className="text-secondary">The name could describe more than one workflow event, so H-Analyze does not choose for you.</p>
          {m.ambiguous[c.index]!.map((rk) => {
            const r = roleOf(m.workflow, rk)!;
            return (
              <label key={rk} className="ws-radio">
                <input type="radio" name={`ws-amb-${c.index}`} checked={m.confirmed[c.index] && m.assign[c.index] === rk} onChange={() => assign(c.index, rk, true)} />
                <span>
                  <strong>{r.label}</strong> <span className="text-secondary">· {r.meaning}</span>
                </span>
              </label>
            );
          })}
          <label className="ws-radio">
            <input type="radio" name={`ws-amb-${c.index}`} checked={m.assign[c.index] === null} onChange={() => assign(c.index, null, false)} />
            <span>None of these: do not use this column</span>
          </label>
        </fieldset>
      ))}

      {dateOrder.map((c) => (
        <fieldset key={c.index} className="card card-wide ws-question" data-testid="ws-date-order">
          <legend className="card-question">Which date format does “{c.name}” use?</legend>
          <p className="text-secondary">Every value reads both month-first and day-first, so the order cannot be detected.</p>
          {formatOptions(c.timestamp!.dateOrderAmbiguous).map((f) => (
            <label key={f.key} className="ws-radio">
              <input
                type="radio"
                name={`ws-fmt-${c.index}`}
                checked={m.formats[c.index] === f.key}
                onChange={() =>
                  patch((mm) => {
                    const formats = [...mm.formats];
                    formats[c.index] = f.key;
                    return { formats };
                  })
                }
              />
              <span>{f.label}</span>
            </label>
          ))}
        </fieldset>
      ))}

      <fieldset className="card card-wide ws-question" data-testid="ws-calendar">
        <legend className="card-question">Are these real operational dates suitable for calendar trend analysis?</legend>
        {(
          [
            ["yes", "Yes"],
            ["no", "No, dates are shifted or deidentified"],
            ["unsure", "Not sure"],
          ] as [CalendarAnswer, string][]
        ).map(([k, label]) => (
          <label key={k} className="ws-radio">
            <input type="radio" name="ws-calendar" checked={m.calendar === k} onChange={() => patch(() => ({ calendar: k }))} />
            <span>{label}</span>
          </label>
        ))}
        <p className="hint">Weekly and monthly trends are shown only for Yes. Hour-of-day patterns do not depend on real calendar dates.</p>
      </fieldset>

      {metrics.length > 0 && (
        <section className="card card-wide" aria-labelledby="ws-targets-h" data-testid="ws-targets">
          <h2 id="ws-targets-h" className="card-question">
            Targets (optional)
          </h2>
          <p className="text-secondary">
            No target is configured by default. You can enter your own: it is shown as a user-provided target, never as a benchmark or clinical standard.
          </p>
          <div className="ws-targets">
            {metrics.map((mt) => (
              <div key={mt.key} className="filter-field">
                <label htmlFor={`ws-t-${mt.key}`}>{mt.label}</label>
                <span className="ws-target-input">
                  <input
                    id={`ws-t-${mt.key}`}
                    type="number"
                    inputMode="decimal"
                    min={1}
                    max={100000}
                    step="any"
                    placeholder="No target configured"
                    value={m.targets[mt.key] ?? ""}
                    aria-describedby="ws-target-unit"
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      patch((mm) => {
                        const targets = { ...mm.targets };
                        if (e.target.value === "" || !Number.isFinite(v) || v <= 0) delete targets[mt.key];
                        else targets[mt.key] = Math.min(v, 100000);
                        return { targets };
                      });
                    }}
                  />
                  <span className="text-secondary">min</span>
                </span>
              </div>
            ))}
          </div>
          <p id="ws-target-unit" className="hint">
            User-provided target, in minutes: records at or under it count as within the target.
          </p>
        </section>
      )}

      <section className="card card-wide" aria-labelledby="ws-issues-h" data-testid="ws-issues">
        <h2 id="ws-issues-h" className="card-question">
          {errors.length ? `${errors.length} to resolve before continuing` : "Ready to validate"}
        </h2>
        {errors.length > 0 && (
          <ul className="ws-issues is-error">
            {errors.map((i) => (
              <li key={i.code + (i.column ?? i.role ?? "")}>{i.message}</li>
            ))}
          </ul>
        )}
        {notes.length > 0 && (
          <ul className="ws-issues">
            {notes.map((i) => (
              <li key={i.code + (i.column ?? i.role ?? "")}>{i.message}</li>
            ))}
          </ul>
        )}
        {s.mappingNote && (
          <p role="status" className="notice">
            {s.mappingNote}
          </p>
        )}
        <div className="ws-actions">
          <button type="button" className="btn-reset" onClick={() => workspace.goto("data")}>
            Back to data
          </button>
          <button type="button" className="btn-reset" onClick={() => workspace.downloadMapping()}>
            Download Mapping
          </button>
          <button type="button" className="btn-reset" onClick={() => importer.current?.click()}>
            Import mapping
          </button>
          <input
            ref={importer}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            tabIndex={-1}
            aria-label="Import a mapping file"
            data-testid="ws-import-mapping"
            onChange={async (e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (!f) return;
              if (f.size > 256 * 1024) {
                workspace.importMapping({});
                return;
              }
              let raw: unknown = null;
              try {
                raw = JSON.parse(await f.text());
              } catch {
                raw = {};
              }
              workspace.importMapping(raw);
            }}
          />
          <button type="button" className="btn-primary" disabled={blocked || !!s.busy} onClick={() => void workspace.confirmMapping()} data-testid="ws-confirm-mapping">
            Confirm mapping and validate
          </button>
        </div>
      </section>
    </div>
  );
}
