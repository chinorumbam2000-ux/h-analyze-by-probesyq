// Confirmed semantic mapping and the workspace metric definitions derived from it.
// The mapping is the user's statement of what each column means; metrics exist only for
// workflow events that were actually mapped (no stage is assumed).
import type { DatasetProfile } from "./profile";
import { TS_FORMATS } from "./profile";
import type { RoleDef, WorkflowKey } from "./semantics";
import { WORKFLOWS, roleOf, timestampRoles } from "./semantics";
import type { ColumnSuggestion } from "./suggest";

export type CalendarAnswer = "yes" | "no" | "unsure";

export interface MappingState {
  workflow: WorkflowKey;
  /** Role assigned to each column (index = column), or null when not used. */
  assign: (string | null)[];
  /** Columns whose timestamp meaning the user chose explicitly. */
  confirmed: boolean[];
  /** Columns that need an explicit meaning (ambiguous names), with their candidate roles. */
  ambiguous: (string[] | null)[];
  /** Timestamp format per column (auto-detected, or the user's choice when the date order is ambiguous). */
  formats: (string | null)[];
  calendar: CalendarAnswer;
  /** User-provided targets in minutes, by metric key. */
  targets: Record<string, number>;
}

export function initialMapping(workflow: WorkflowKey, profile: DatasetProfile, suggestions: ColumnSuggestion[]): MappingState {
  return {
    workflow,
    assign: suggestions.map((s) => s.role),
    confirmed: suggestions.map(() => false),
    ambiguous: suggestions.map((s) => s.ambiguous),
    formats: profile.columns.map((c) => c.timestamp?.format ?? null),
    calendar: "unsure",
    targets: {},
  };
}

/** Column mapped to a role (first one when the mapping is invalid and has duplicates). */
export function columnFor(m: MappingState, role: string): number | null {
  const i = m.assign.indexOf(role);
  return i >= 0 ? i : null;
}

export function mappedRoles(m: MappingState, kind?: RoleDef["kind"]): RoleDef[] {
  return WORKFLOWS[m.workflow].roles.filter((r) => (!kind || r.kind === kind) && m.assign.includes(r.key));
}

// ------------------------------------------------------------------------- metric definitions
export interface MetricDef {
  key: string;
  label: string;
  start: string;
  end: string;
  kind: "end_to_end" | "stage" | "span";
  primary: boolean;
  /** A consecutive stage of the complete-path chain (used for stage contribution). */
  inPath: boolean;
}

export const MAX_METRICS = 10;

/** Metrics measurable from the mapped timestamps of a workflow (template order). */
export function deriveMetrics(workflow: WorkflowKey, mapped: string[]): MetricDef[] {
  const wf = WORKFLOWS[workflow];
  const order = timestampRoles(workflow).filter((r) => mapped.includes(r.key));
  const chain = order.filter((r) => !r.conditional);
  const label = (s: string, e: string) => wf.spans.find((x) => x.start === s && x.end === e)?.label ?? `${roleOf(workflow, s)!.label} → ${roleOf(workflow, e)!.label}`;
  const out: MetricDef[] = [];
  const add = (start: string, end: string, kind: MetricDef["kind"], inPath: boolean) => {
    const existing = out.find((m) => m.start === start && m.end === end);
    if (existing) {
      existing.inPath ||= inPath;
      return;
    }
    out.push({ key: `${start}__${end}`, label: label(start, end), start, end, kind, primary: false, inPath });
  };
  for (let i = 0; i + 1 < chain.length; i++) add(chain[i].key, chain[i + 1].key, "stage", true);
  if (chain.length >= 3) add(chain[0].key, chain[chain.length - 1].key, "end_to_end", false);
  for (const s of wf.spans) if (mapped.includes(s.start) && mapped.includes(s.end)) add(s.start, s.end, "span", false);
  if (!out.length) return out;
  // Primary measure: the workflow's headline interval when mapped, else the widest chain interval.
  const preferred = workflow === "ed" ? ["arrival_time__departure_time"] : ["collection_time__result_time", "order_time__result_time", "receipt_time__result_time"];
  const widest = chain.length >= 2 ? `${chain[0].key}__${chain[chain.length - 1].key}` : out[0].key;
  const primaryKey = preferred.find((k) => out.some((m) => m.key === k)) ?? widest;
  const primary = out.find((m) => m.key === primaryKey) ?? out[0];
  primary.primary = true;
  const rest = out.filter((m) => m !== primary);
  rest.sort((a, b) => Number(b.inPath) - Number(a.inPath));
  return [primary, ...rest].slice(0, MAX_METRICS);
}

// ------------------------------------------------------------------------- validation
export interface Issue {
  level: "error" | "warning" | "info";
  code: string;
  message: string;
  column?: number;
  role?: string;
}

export function validateMapping(m: MappingState, profile: DatasetProfile): Issue[] {
  const wf = WORKFLOWS[m.workflow];
  const issues: Issue[] = [];
  const name = (i: number) => `“${profile.columns[i].name}”`;
  // Each role at most once.
  for (const role of wf.roles) {
    const cols = m.assign.map((r, i) => (r === role.key ? i : -1)).filter((i) => i >= 0);
    if (cols.length > 1) issues.push({ level: "error", code: "duplicate_mapping", role: role.key, message: `${role.label} is mapped to ${cols.map(name).join(" and ")}. Map each healthcare field to one column.` });
  }
  for (const role of wf.roles.filter((r) => r.required)) {
    if (columnFor(m, role.key) === null) issues.push({ level: "error", code: "missing_required", role: role.key, message: `${role.label} is required: map the column that identifies each ${wf.unit}.` });
  }
  m.assign.forEach((roleKey, i) => {
    if (!roleKey) return;
    const role = roleOf(m.workflow, roleKey);
    const col = profile.columns[i];
    if (!role) {
      issues.push({ level: "error", code: "unknown_role", column: i, message: `${name(i)} is mapped to a field that the ${wf.label.toLowerCase()} does not have.` });
      return;
    }
    if (col.sensitive) {
      issues.push({ level: "error", code: "sensitive_mapped", column: i, message: `${name(i)} looks like ${col.sensitive} and is excluded from analysis.` });
      return;
    }
    if (role.kind === "timestamp") {
      const ts = col.timestamp;
      const ok = ts?.ok ?? 0;
      if (col.type !== "timestamp" && col.type !== "date" && (!ts || ok < 0.5 * col.nonNull)) {
        issues.push({ level: "error", code: "invalid_timestamp", column: i, role: roleKey, message: `${name(i)} cannot be ${role.label}: its values are not readable timestamps.` });
        return;
      }
      if (m.ambiguous[i] && !m.confirmed[i]) {
        issues.push({ level: "error", code: "ambiguous_timestamp", column: i, role: roleKey, message: `What does ${name(i)} represent? Choose its meaning before continuing.` });
      }
      if (ts?.dateOrderAmbiguous && !m.formats[i]) {
        issues.push({ level: "error", code: "date_order", column: i, role: roleKey, message: `${name(i)} could be month-first or day-first. Choose the date format.` });
      }
      if (ts && ts.ok < col.nonNull) {
        const bad = col.nonNull - ts.ok;
        issues.push({ level: "warning", code: "partial_timestamp", column: i, role: roleKey, message: `${bad.toLocaleString("en-US")} value${bad === 1 ? "" : "s"} in ${name(i)} cannot be read as timestamps; they will be flagged as unreadable.` });
      }
      if (col.type === "date") {
        issues.push({ level: "warning", code: "date_only", column: i, role: roleKey, message: `${name(i)} has dates without times: durations will only be whole days.` });
      }
    } else if (role.kind === "identifier") {
      if (col.type === "timestamp" || col.type === "date") issues.push({ level: "error", code: "invalid_identifier", column: i, role: roleKey, message: `${name(i)} holds timestamps and cannot be ${role.label}.` });
      else if (col.nonNull < col.rows && role.required) {
        const k = col.rows - col.nonNull;
        issues.push({ level: "warning", code: "identifier_missing", column: i, role: roleKey, message: `${k.toLocaleString("en-US")} row${k === 1 ? "" : "s"} have no ${role.label}; they will be excluded.` });
      }
    } else {
      if (col.type === "timestamp" || col.type === "date") issues.push({ level: "error", code: "invalid_dimension", column: i, role: roleKey, message: `${name(i)} holds timestamps; map it as a workflow timestamp, not as ${role.label}.` });
      else if (col.distinct > 50) issues.push({ level: "warning", code: "many_categories", column: i, role: roleKey, message: `${role.label} (${name(i)}) has ${col.distinct.toLocaleString("en-US")} distinct values; charts show the 15 largest groups.` });
    }
  });
  const mappedTs = mappedRoles(m, "timestamp").map((r) => r.key);
  if (deriveMetrics(m.workflow, mappedTs).length === 0) {
    issues.push({ level: "error", code: "no_metric", message: `Map at least two workflow timestamps (for example ${m.workflow === "lab" ? "Specimen collected and Result available" : "Arrival and Departure"}) so a turnaround time can be measured.` });
  }
  if (m.workflow === "lab" && columnFor(m, "test") === null) {
    issues.push({ level: "info", code: "no_test", message: "No Test column is mapped: each specimen ID is treated as one workflow." });
  }
  if (m.calendar !== "yes") issues.push({ level: "info", code: "calendar_off", message: "Calendar trends stay off unless you confirm the timestamps are real operational dates." });
  return issues;
}

export function blocking(issues: Issue[]): boolean {
  return issues.some((i) => i.level === "error");
}

export function formatLabel(key: string | null): string {
  return TS_FORMATS.find((f) => f.key === key)?.label ?? "Not detected";
}
