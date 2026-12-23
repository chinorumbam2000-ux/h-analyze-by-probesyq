// Mapping suggestions for the Healthcare Data Workspace. A suggestion is a candidate with a
// confidence and a reason; the user confirms or changes every mapping. Timestamps whose name
// fits materially different workflow events (e.g. "result_time": available, verified or
// transmitted?) are marked ambiguous and cannot be used until the user says what they mean.
import type { ColumnProfile, DatasetProfile } from "./profile";
import type { RoleDef, WorkflowKey } from "./semantics";
import { WORKFLOWS, normalizeName, stripTimeWords } from "./semantics";

export type Confidence = "high" | "medium" | "low";

export interface ColumnSuggestion {
  column: number;
  role: string | null;
  confidence: Confidence | null;
  /** Candidate meanings when the name fits several workflow events; the user must choose. */
  ambiguous: string[] | null;
  reason: string;
}

/** Bare timestamp names that fit several events of a workflow. */
const AMBIGUOUS: Record<WorkflowKey, { words: string[]; candidates: string[]; why: string }[]> = {
  lab: [
    { words: ["result", "results", "resulted", "report", "reported", "result date"], candidates: ["result_time", "verification_time", "interface_time"], why: "a result time can mean available, verified or transmitted" },
    { words: ["complete", "completed", "final", "finalized", "finalised", "done"], candidates: ["result_time", "verification_time"], why: "a completion time can mean result available or result verified" },
  ],
  ed: [
    { words: ["admit", "admission", "admitted", "admit date"], candidates: ["disposition_time", "admission_time"], why: "an admit time can mean the admission decision or the inpatient admission" },
    { words: ["discharge", "discharged", "discharge date"], candidates: ["disposition_time", "departure_time"], why: "a discharge time can mean the discharge decision or the departure" },
  ],
};

const GENERIC_TIME = new Set(["", "start", "end", "begin", "finish", "finished", "stop", "event", "update", "updated", "last", "close", "closed", "created", "modified", "time", "date"]);

function tokensOf(s: string): Set<string> {
  return new Set(s.split(" ").filter(Boolean));
}

/** 3: the name is a synonym; 2: the name contains every word of a synonym; 0: no match. */
export function nameScore(column: string, role: RoleDef): number {
  const n = normalizeName(column);
  const core = role.kind === "timestamp" ? stripTimeWords(n) : n;
  const words = tokensOf(core);
  let best = 0;
  for (const syn of role.synonyms) {
    if (core === syn || n === syn) return 3;
    const s = syn.split(" ");
    if (s.length && s.every((w) => words.has(w)) && (s.length > 1 || s[0].length >= 3)) best = Math.max(best, 2);
  }
  return best;
}

export function typeFits(role: RoleDef, col: ColumnProfile): boolean {
  if (col.sensitive || col.type === "empty") return false;
  if (role.kind === "timestamp") return col.type === "timestamp" || col.type === "date";
  if (role.kind === "identifier") return col.type !== "timestamp" && col.type !== "date";
  return col.type === "categorical" || (col.type === "text" && col.distinct <= 500) || (col.type === "numeric" && col.distinct <= 50);
}

export function ambiguityOf(workflow: WorkflowKey, column: string): { candidates: string[]; why: string } | null {
  const core = stripTimeWords(normalizeName(column));
  if (GENERIC_TIME.has(core)) {
    return { candidates: WORKFLOWS[workflow].roles.filter((r) => r.kind === "timestamp").map((r) => r.key), why: "the name does not say which workflow event it records" };
  }
  for (const f of AMBIGUOUS[workflow]) if (f.words.includes(core)) return { candidates: f.candidates, why: f.why };
  return null;
}

/** Suggested mapping for every column, one column per role and one role per column. */
export function suggestMapping(workflow: WorkflowKey, profile: DatasetProfile): ColumnSuggestion[] {
  const wf = WORKFLOWS[workflow];
  const out: ColumnSuggestion[] = profile.columns.map((c) => ({
    column: c.index,
    role: null,
    confidence: null,
    ambiguous: null,
    reason: c.sensitive ? `Possible ${c.sensitive}: excluded from analysis and previews` : c.type === "empty" ? "Every value is empty" : "No healthcare meaning suggested",
  }));
  const pairs: { col: ColumnProfile; role: RoleDef; score: number; fits: boolean; amb: { candidates: string[]; why: string } | null }[] = [];
  for (const col of profile.columns) {
    if (col.sensitive || col.type === "empty") continue;
    const isTime = col.type === "timestamp" || col.type === "date";
    const amb = isTime ? ambiguityOf(workflow, col.name) : null;
    if (amb) {
      const role = wf.roles.find((r) => r.key === amb.candidates[0])!;
      pairs.push({ col, role, score: amb.candidates.length > 3 ? 1 : 2.5, fits: true, amb });
      continue;
    }
    for (const role of wf.roles) {
      if (isTime !== (role.kind === "timestamp")) continue;
      const score = nameScore(col.name, role);
      if (score >= 2) pairs.push({ col, role, score, fits: typeFits(role, col), amb: null });
    }
  }
  pairs.sort((a, b) => Number(b.fits) - Number(a.fits) || b.score - a.score || a.col.index - b.col.index);
  const usedRole = new Set<string>();
  const usedCol = new Set<number>();
  for (const p of pairs) {
    if (usedRole.has(p.role.key) || usedCol.has(p.col.index)) continue;
    // A generic name ("timestamp") is listed as a candidate but not pre-assigned.
    if (p.amb && p.amb.candidates.length > 3) {
      out[p.col.index] = { column: p.col.index, role: null, confidence: "low", ambiguous: p.amb.candidates, reason: `Timestamp: ${p.amb.why}` };
      usedCol.add(p.col.index);
      continue;
    }
    usedRole.add(p.role.key);
    usedCol.add(p.col.index);
    let confidence: Confidence = p.score >= 3 ? "high" : "medium";
    let reason = p.score >= 3 ? `Column name matches “${p.role.label}”` : `Column name contains words of “${p.role.label}”`;
    if (!p.fits) {
      confidence = "low";
      reason = `Name suggests “${p.role.label}”, but the values do not look like ${p.role.kind === "timestamp" ? "timestamps" : p.role.kind === "identifier" ? "identifiers" : "categories"}`;
    }
    if (p.amb) {
      confidence = "medium";
      reason = `Ambiguous timestamp: ${p.amb.why}`;
    }
    out[p.col.index] = { column: p.col.index, role: p.role.key, confidence, ambiguous: p.amb?.candidates ?? null, reason };
  }
  return out;
}

export interface WorkflowFit {
  workflow: WorkflowKey;
  score: number;
  matched: string[];
}

export interface WorkflowAssessment {
  timestampColumns: number;
  fits: WorkflowFit[];
  /** Most compatible workflow, or null when the data does not clearly fit one. */
  suggested: WorkflowKey | null;
  /** Fewer than two usable timestamps: no turnaround time can be measured. */
  unsupported: boolean;
  /** No column name matched any healthcare field (manual mapping still possible). */
  unrecognized: boolean;
}

export function assessWorkflow(profile: DatasetProfile): WorkflowAssessment {
  const timestampColumns = profile.columns.filter((c) => !c.sensitive && (c.type === "timestamp" || c.type === "date")).length;
  const fits: WorkflowFit[] = (["lab", "ed"] as WorkflowKey[]).map((workflow) => {
    const sug = suggestMapping(workflow, profile).filter((s) => s.role && s.confidence !== "low");
    let score = 0;
    const matched: string[] = [];
    for (const s of sug) {
      const role = WORKFLOWS[workflow].roles.find((r) => r.key === s.role)!;
      // Ambiguous and shared fields (identifiers, generic dimensions) count less than specific events.
      const w = role.kind === "timestamp" ? (s.ambiguous ? 1 : 2) : role.required ? 2 : 1;
      score += w;
      matched.push(role.label);
    }
    return { workflow, score, matched };
  });
  const [a, b] = [...fits].sort((x, y) => y.score - x.score);
  const suggested = a.score >= 4 && a.score > b.score ? a.workflow : null;
  return { timestampColumns, fits, suggested, unsupported: timestampColumns < 2, unrecognized: fits.every((f) => f.score === 0) };
}
