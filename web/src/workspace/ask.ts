// Ask H-Analyze over the Healthcare Data Workspace ("My data" context, ADR-011).
//
//   question -> controlled intent -> workspace metric registry -> approved analytical query
//            -> local DuckDB-Wasm (the dashboard's own result cache) -> evidence objects -> answer
//
// Deterministic: no free SQL, no language model, nothing leaves the browser. The engine knows
// only the workspace analytics it was given; it has no access to the published MIMIC results,
// so an answer in this context can never cite them.
import type { Answer, AnswerGroup } from "../ask/compose";
import { normalize } from "../ask/normalize";
import type { EvidenceObject } from "../ask/types";
import type { Result, Row } from "../data/types";
import type { Filter, StatKey, WorkspaceAnalytics } from "./analytics";
import { STATS, UNSTABLE_MARK } from "./analytics";
import { INTERPRET_STEPS, interpretIntent, statementEvidence } from "../interpret/ask";
import type { InterpretIntent } from "../interpret/ask";
import { interpretVisual } from "../interpret/engine";
import { workspaceReliability } from "../interpret/reliability";
import { executiveSummary } from "../interpret/summary";
import { bottleneck, groupable, stageResult } from "./dashboard";
import { fmtCount, fmtMinutes, fmtShare } from "./format";
import type { WorkspaceDimension, WorkspaceMetric } from "./model";
import { NONE } from "./model";
import { WORKFLOWS, roleOf } from "./semantics";

export const WORKSPACE_TIER = "My uploaded data · Healthcare Data Workspace";

export interface WorkspaceAskInfo {
  /** "column -> meaning" lines of the confirmed mapping. */
  mapping: { column: string; meaning: string }[];
  sourceLabel: string;
}

interface Context {
  metric: string;
  stat: StatKey;
  dimension: string | null;
  filter: Filter | null;
  intent: string;
}

type StatWord = { stat: StatKey; words: string[] };
const STAT_WORDS: StatWord[] = [
  { stat: "tat_p90_minutes", words: ["p90", "90th", "90 percentile", "ninetieth", "slowest 10", "tail"] },
  { stat: "tat_mean_minutes", words: ["mean", "average", "avg"] },
  { stat: "tat_max_minutes", words: ["maximum", "max", "longest single", "worst case"] },
  { stat: "tat_min_minutes", words: ["minimum", "min", "shortest single", "quickest single"] },
  { stat: "workflow_count", words: ["how many", "count", "number of", "volume", "how much volume"] },
  { stat: "tat_median_minutes", words: ["median", "typical", "middle", "50th"] },
];

const RANK_DESC = ["longest", "highest", "slowest", "worst", "most time", "largest", "biggest", "longer", "slower", "top"];
const RANK_ASC = ["shortest", "lowest", "fastest", "quickest", "best", "least", "smallest", "shorter", "faster"];
const COMPARE = ["compare", "comparison", "differ", "difference", "different", "vs", "versus", "by", "across", "between", "each", "breakdown", "split"];
const BOTTLENECK = ["bottleneck", "accumulate", "where does time", "where does the time", "where is time", "which stage", "stage", "step", "delay", "where does most", "time spent", "spend time"];
const QUALITY = ["quality", "issue", "problem", "excluded", "exclusion", "flag", "flagged", "missing", "invalid", "negative", "duplicate", "clean", "error", "bad data", "unreadable"];
const METHOD = ["mapping", "mapped", "column", "field", "how was", "calculated", "computed", "methodology", "method", "definition", "defined", "what data", "which data", "data source"];
const CAUSAL = ["why", "cause", "caused", "causing", "because", "due to", "reason", "explain why", "driver", "drive", "lead to"];
const PATIENT = ["which patient", "patient name", "patient id", "patient identifier", "patient number", "patient detail", "patient record", "patient level", "specific patient", "individual patient", "list patient", "list of patient", "patients who", "name of", "mrn", "medical record", "date of birth", "dob", "address", "phone", "who is", "who was", "show the rows", "show rows", "show me the rows", "raw data", "row level", "specific record", "record id", "which specimen", "which encounter", "export rows", "list encounter", "list specimen"];
const CLINICAL = ["diagnos*", "treat", "treatment", "medication", "dose", "prescri*", "clinical advice", "should the patient", "prognosis", "symptom", "disease"];
const SQL_WORDS = ["sql", "select ", " from ", "query the database", "drop table", "delete from"];
const PUBLIC = ["mimic", "physionet", "public data", "public analytics", "beth israel", "bidmc", "open sample"];
const CALENDAR = ["trend", "over time", "weekly", "monthly", "per week", "per month", "by week", "by month", "day of week", "weekday", "weekend", "month", "week", "year", "season", "quarter", "last month", "previous period"];
const TARGET = ["target", "goal", "threshold", "within", "meet", "breach"];
const HOUR = ["hour", "time of day", "overnight", "night", "morning", "afternoon", "evening"];

const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whole-word phrase match (an optional plural "s"); a trailing "*" matches a word prefix. */
export function has(q: string, words: string[]): boolean {
  return words.some((w) => {
    if (w.startsWith(" ") || w.endsWith(" ")) return ` ${q} `.includes(w);
    if (w.endsWith("*")) return new RegExp(`(^| )${esc(w.slice(0, -1))}`).test(q);
    return new RegExp(`(^| )${esc(w)}s?( |$)`).test(q);
  });
}

/** Synonyms of the dimensions (role keys) used in questions. */
const DIM_WORDS: Record<string, string[]> = {
  test: ["test", "tests", "assay", "analyte"],
  test_category: ["category", "categories", "test category", "section", "discipline"],
  priority: ["priority", "priorities", "urgency"],
  care_unit: ["unit", "units", "care unit", "location", "ward", "area", "zone"],
  department: ["department", "departments", "dept", "service"],
  shift: ["shift", "shifts"],
  encounter_type: ["encounter type", "visit type", "patient class", "type"],
  acuity: ["acuity", "esi", "triage level", "severity"],
  arrival_mode: ["arrival mode", "mode of arrival", "arrival method", "ambulance", "walk in"],
  disposition: ["disposition", "dispositions", "outcome", "admitted vs discharged"],
  hour_of_day: ["hour", "time of day", "hour of day"],
  day_of_week: ["day of week", "weekday", "weekend"],
  week: ["week", "weekly", "per week"],
  month: ["month", "monthly", "per month"],
};

/** Role words used to recognise a named interval ("collection to result", "door to provider"). */
const ROLE_WORDS: Record<string, string[]> = {
  order_time: ["order", "ordered", "request"],
  collection_time: ["collection", "collected", "collect", "draw", "drawn"],
  receipt_time: ["receipt", "received", "receive", "in lab", "accession"],
  analysis_start_time: ["analysis start", "analysis"],
  result_time: ["result", "resulted", "results", "reported"],
  verification_time: ["verification", "verified", "verify", "authorised", "authorized"],
  interface_time: ["interface", "transmitted", "transmission", "ehr"],
  arrival_time: ["arrival", "arrive", "arrived", "door", "registration", "check in"],
  triage_time: ["triage"],
  provider_time: ["provider", "doctor", "physician", "md", "seen", "clinician"],
  diagnostic_time: ["diagnostic", "diagnostics", "imaging"],
  disposition_time: ["disposition decision", "decision", "dispo"],
  admission_time: ["admission", "admitted", "admit"],
  departure_time: ["departure", "depart", "discharge", "discharged", "leave", "left"],
};

/** The statistic's name inside a sentence ("median", "P90", "mean"). */
function statWord(stat: StatKey): string {
  const d = STATS[stat].display.replace(" TAT", "");
  return /^P\d/.test(d) ? d : d.toLowerCase();
}

/** A metric label inside a sentence ("length of stay (Arrival → Departure)"). */
function phrase(m: WorkspaceMetric): string {
  return m.label.replace(/^Length of stay/, "length of stay");
}

function statOf(q: string): StatKey | null {
  for (const s of STAT_WORDS) if (has(q, s.words)) return s.stat;
  return null;
}

export class WorkspaceAskEngine {
  private context: Context | null = null;
  private nextId = 1;

  constructor(
    private readonly a: WorkspaceAnalytics,
    private readonly info: WorkspaceAskInfo,
  ) {}

  get model() {
    return this.a.model;
  }

  clear(): void {
    this.context = null;
  }

  /** Starter questions from what this workspace can actually answer. */
  starters(): string[] {
    const m = this.model;
    const wf = WORKFLOWS[m.workflow];
    const p = m.primary;
    const dims = groupable(this.a, p);
    const out: string[] = [];
    const name = m.workflow === "ed" && p.key === "arrival_time__departure_time" ? "length of stay" : "turnaround time";
    out.push(`What is the median ${name}?`);
    const longest = [...dims].sort((x, y) => y.values.length - x.values.length)[0];
    if (longest) out.push(`Which ${roleOf(m.workflow, longest.key)?.label.toLowerCase() ?? longest.label.toLowerCase()} has the longest ${m.workflow === "ed" ? "length of stay" : "TAT"}?`);
    const compareDim = dims.find((d) => ["priority", "acuity"].includes(d.key)) ?? dims.find((d) => d !== longest);
    if (compareDim) out.push(`How does ${m.workflow === "ed" ? "length of stay" : "TAT"} differ by ${compareDim.label.toLowerCase()}?`);
    if (bottleneck(m.stages)) out.push(m.workflow === "ed" ? "Where does patient time accumulate?" : "Where does most workflow time accumulate?");
    const p90Dim = dims.find((d) => d.key === "department") ?? dims[0];
    if (p90Dim && p90Dim !== longest) out.push(`Which ${p90Dim.label.toLowerCase()} has the highest P90?`);
    if (p.target !== null) out.push("What share is within the target?");
    out.push("What data-quality issues were found?");
    out.push(`How was ${wf.primaryLabel} calculated?`);
    return out;
  }

  private metricFor(q: string): { metric: WorkspaceMetric | null; unavailable: string | null } {
    const m = this.model;
    const roles = Object.keys(ROLE_WORDS).filter((r) => roleOf(m.workflow, r));
    const pos = (r: string) => {
      let best = -1;
      for (const w of ROLE_WORDS[r]) {
        const i = ` ${q} `.indexOf(` ${w}`);
        if (i >= 0 && (best < 0 || i < best)) best = i;
      }
      return best;
    };
    const named = roles.map((r) => ({ r, i: pos(r) })).filter((x) => x.i >= 0).sort((x, y) => x.i - y.i);
    if (/\blength of stay\b|\blos\b|\bhow long (do|does) (patients|patient|encounters|visits) stay/.test(q) && m.workflow === "ed") {
      const los = m.metrics.find((x) => x.key === "arrival_time__departure_time");
      return los ? { metric: los, unavailable: null } : { metric: null, unavailable: "Length of stay needs mapped Arrival and Departure timestamps." };
    }
    if (/door to provider|door to doctor/.test(q)) named.splice(0, named.length, { r: "arrival_time", i: 0 }, { r: "provider_time", i: 1 });
    if (named.length >= 2) {
      const [s, e] = [named[0].r, named[named.length - 1].r];
      const found = m.metrics.find((x) => x.start === s && x.end === e) ?? m.metrics.find((x) => x.start === e && x.end === s);
      if (found) return { metric: found, unavailable: null };
      const missing = [s, e].filter((r) => !m.metrics.some((x) => x.start === r || x.end === r));
      const label = (r: string) => roleOf(m.workflow, r)!.label;
      return {
        metric: null,
        unavailable: missing.length
          ? `${label(s)} → ${label(e)} is not available: no ${missing.map((r) => label(r).toLowerCase()).join(" or ")} timestamp was mapped.`
          : `${label(s)} → ${label(e)} is not one of the measures of this workspace.`,
      };
    }
    if (named.length === 1) {
      const r = named[0].r;
      const mapped = m.metrics.some((x) => x.start === r || x.end === r);
      if (!mapped && !["result_time", "departure_time", "arrival_time", "collection_time"].includes(r)) {
        return { metric: null, unavailable: `No ${roleOf(m.workflow, r)!.label.toLowerCase()} timestamp was mapped, so measures involving it are not available.` };
      }
      const ending = m.metrics.find((x) => x.end === r && x.primary) ?? m.metrics.find((x) => x.end === r && x.start === m.primary.start) ?? m.metrics.find((x) => x.end === r);
      if (ending && r !== m.primary.start) return { metric: ending, unavailable: null };
    }
    return { metric: null, unavailable: null };
  }

  private dimensionFor(q: string): WorkspaceDimension | null {
    const dims = this.model.dimensions;
    let best: { d: WorkspaceDimension; len: number } | null = null;
    for (const d of dims) {
      const words = [...(DIM_WORDS[d.key] ?? []), normalize(d.label)];
      for (const w of words) if (has(q, [w]) && (!best || w.length > best.len)) best = { d, len: w.length };
    }
    return best?.d ?? null;
  }

  private filterFor(q: string): Filter | null {
    let best: { f: Filter; len: number } | null = null;
    for (const d of this.model.dimensions) {
      for (const v of d.values) {
        if (v.value === NONE) continue;
        const t = normalize(v.label);
        if (t.length < 2 || ["all", "other", "none", "yes", "no"].includes(t)) continue;
        if (has(q, [t]) && (!best || t.length > best.len)) best = { f: { dimension: d.key, value: v.value }, len: t.length };
      }
    }
    return best?.f ?? null;
  }

  /** Analytical answers set the follow-up context (memory only); other answers keep it. */
  private remember(c: Context): Partial<Answer> {
    this.context = c;
    return {};
  }

  private id(): number {
    return this.nextId++;
  }

  private base(question: string, kind: Answer["kind"], headline: string, extra: Partial<Answer> = {}): Answer {
    return {
      id: this.id(),
      question,
      kind,
      headline,
      groups: [],
      points: [],
      limitations: [],
      evidence: [],
      metadata: [],
      withheld: [],
      chart: null,
      visual: null,
      dashboard: null,
      options: [],
      sources: [],
      steps: [],
      log: [],
      causal: false,
      contextUsed: false,
      corrected: [],
      context: null,
      ...extra,
    };
  }

  private evidence(result: Result, row: Row, stat: StatKey, scope: "row" | "total", metric: WorkspaceMetric): EvidenceObject | null {
    const cell = row.values[stat];
    if (!cell || cell.value === null) return null;
    const dims: Record<string, string> = {};
    const dimValues: Record<string, string | number | null> = {};
    for (const [k, v] of Object.entries(row.dimensions)) {
      dims[k] = v.label;
      dimValues[k] = v.value;
    }
    const q = result.quality_context;
    return {
      finding: `${STATS[stat].display} of ${metric.label}${Object.keys(dims).length ? ` for ${Object.values(dims).join(" · ")}` : ""}: ${cell.display}`,
      metric: `${metric.key}.${stat}`,
      value: cell.value,
      display: cell.display,
      unit: STATS[stat].unit,
      comparison: stat === "tat_median_minutes" ? (row.target?.tat_median_minutes ?? null) : null,
      dimensions: dims,
      dimension_values: dimValues,
      filters: result.request.filters ?? {},
      sample_size: row.values.workflow_count?.value ?? cell.n ?? 0,
      stability: cell.status === "below_display_min_n" ? "unstable_small_n" : "ok",
      scope,
      quality_context: q
        ? { population: q.population?.display ?? null, eligible: q.eligible?.display ?? null, excluded: q.excluded?.display ?? null, exclusion_rate: q.exclusion_rate?.display ?? null, flagged_eligible: q.flagged_eligible?.display ?? null }
        : null,
      limitations: (result.limitations ?? []).map((l) => l.text),
      data_tier: WORKSPACE_TIER,
      source_query_id: result.query_id,
    };
  }

  private group(row: Row, stat: StatKey, label: string): AnswerGroup {
    const c = row.values[stat];
    const t = stat === "tat_median_minutes" ? row.target?.tat_median_minutes : null;
    return { label, value: c?.value ?? null, unit: STATS[stat].unit, display: c?.display ?? "–", n: row.values.workflow_count?.value ?? null, status: t?.status ?? null, statusLabel: t?.status_label ?? null, ...(stat === "within_target_share" ? { targetName: "user-provided target" } : {}) };
  }

  private log(intent: string, metric: WorkspaceMetric | null, stat: StatKey | null, dim: string | null, filter: Filter | null, contextUsed: boolean) {
    const dlabel = (k: string) => this.a.dimension(k)?.label ?? k;
    return [
      { label: "Context", value: "My uploaded data (local workspace)" },
      { label: "Intent", value: intent },
      ...(metric ? [{ label: "Measure", value: metric.label }] : []),
      ...(stat ? [{ label: "Statistic", value: STATS[stat].display }] : []),
      ...(dim ? [{ label: "Grouped by", value: dlabel(dim) }] : []),
      ...(filter ? [{ label: "Filter", value: `${dlabel(filter.dimension)} = ${this.valueLabel(filter)}` }] : []),
      { label: "Follow-up", value: contextUsed ? "Yes: used the previous question" : "No" },
    ];
  }

  private valueLabel(f: Filter): string {
    return this.a.dimension(f.dimension)?.values.find((v) => v.value === f.value)?.label ?? f.value;
  }

  private steps(query: boolean): string[] {
    return [
      "Matched the question to a registered workspace intent (no SQL was generated from the question).",
      ...(query ? ["Ran the approved analytical query for that intent in the local DuckDB-Wasm engine (the same cached result the dashboard uses).", "Stated only numbers present in the evidence objects of that result."] : ["Answered from the workspace's own registry and quality summary."]),
      "Nothing was sent over the network; no external model was used.",
    ];
  }

  private options(): { label: string; question: string }[] {
    return this.starters().slice(0, 4).map((q) => ({ label: q, question: q }));
  }

  async ask(question: string): Promise<Answer> {
    const text = question.trim().slice(0, 300);
    const q = normalize(text);
    const m = this.model;

    // ---- declines and redirects
    if (has(` ${text.toLowerCase()} `, SQL_WORDS)) {
      return this.base(text, "decline", "Ask H-Analyze does not run SQL. Ask about a measure, a group or data quality instead.", { reason: "sql", options: this.options(), steps: this.steps(false), log: this.log("Decline: SQL", null, null, null, null, false) });
    }
    if (has(q, PUBLIC)) {
      return this.base(text, "decline", "This conversation is about your uploaded data. Switch to “Public analytics” to ask about the MIMIC-IV open sample.", { reason: "context", options: this.options(), steps: this.steps(false), log: this.log("Redirect: public analytics", null, null, null, null, false) });
    }
    if (has(q, CLINICAL)) {
      return this.base(text, "decline", "H-Analyze is an operational analytics application: it does not give diagnosis, treatment or other clinical advice.", { reason: "clinical", options: this.options(), steps: this.steps(false), log: this.log("Decline: clinical", null, null, null, null, false) });
    }
    if (has(q, PATIENT)) {
      return this.base(text, "decline", "Ask H-Analyze answers with aggregate measures only. It does not show individual rows, patients or identifiers, even from your own file.", {
        reason: "patient_level",
        points: ["Identifiers and fields that look like personal information are masked or excluded in the workspace."],
        options: this.options(),
        steps: this.steps(false),
        log: this.log("Decline: record-level", null, null, null, null, false),
      });
    }

    // ---- interpretation intents (the Executive Summary's own rules)
    const ii = interpretIntent(q);
    if (ii) return this.interpretAnswer(text, q, ii);

    const causal = has(q, CAUSAL);
    const quality = has(q, QUALITY) && !has(q, ["target"]);
    const method = has(q, METHOD) && !has(q, ["which test", "which department", "longest", "median", "p90"]);
    const neck = has(q, BOTTLENECK);
    const calendarAsked = has(q, CALENDAR) && !has(q, ["hour"]);

    if (quality && !neck) return this.qualityAnswer(text);
    if (method) return this.methodAnswer(text);

    // ---- analytical intents
    const { metric: namedMetric, unavailable } = this.metricFor(q);
    if (unavailable) {
      return this.base(text, "decline", unavailable, { reason: "unavailable_metric", points: [`Measures in this workspace: ${m.metrics.map((x) => x.label).join("; ")}.`], options: this.options(), steps: this.steps(false), log: this.log("Unavailable measure", null, null, null, null, false) });
    }
    if (calendarAsked && !m.calendar) {
      return this.base(text, "decline", "Calendar trends are off for this workspace: the dates were not confirmed as real operational dates.", {
        reason: "calendar",
        points: ["To enable weekly and monthly views, return to Mapping and answer “Yes” to “Are these real operational dates suitable for calendar trend analysis?”."],
        options: this.options(),
        steps: this.steps(false),
        log: this.log("Decline: calendar", null, null, null, null, false),
      });
    }
    if (neck) return this.stageAnswer(text, causal);

    const ctx = this.context;
    let stat = statOf(q);
    let dimension = this.dimensionFor(q)?.key ?? (has(q, HOUR) ? "hour_of_day" : null);
    let filter = this.filterFor(q);
    let metric = namedMetric;
    const ranking = has(q, RANK_DESC) ? "desc" : has(q, RANK_ASC) ? "asc" : null;
    const compare = has(q, COMPARE);
    const target = has(q, TARGET) && !has(q, ["by target"]);
    // A follow-up ("what about P90?", "and for STAT?") reuses the previous question's parts.
    const short = q.split(" ").length <= 6;
    const contextUsed = !!ctx && short && !metric && (/^(what about|how about|and|what of|same for)\b/.test(q) || (!dimension && !ranking && !compare && (stat !== null || filter !== null)));
    if (contextUsed && ctx) {
      metric = this.a.metric(ctx.metric);
      stat ??= ctx.stat;
      if (!dimension && !filter) dimension = ctx.dimension;
      if (!filter && ctx.filter && !dimension) filter = ctx.filter;
    }
    metric ??= m.primary;
    if (dimension && filter && dimension === filter.dimension && !ranking && !compare) dimension = null;
    if (dimension && !metric.allowedDimensions.includes(dimension)) {
      return this.base(text, "decline", `${this.a.dimension(dimension)?.label ?? dimension} is not available for ${phrase(metric)}.`, { reason: "unavailable_dimension", options: this.options(), steps: this.steps(false), log: this.log("Unavailable dimension", metric, null, dimension, null, false) });
    }

    if (target) {
      if (metric.target === null) {
        return this.base(text, "answer", `No target is configured for ${phrase(metric)}.`, {
          classLabel: "Targets",
          points: ["Uploaded data has no target by default; H-Analyze does not apply its illustrative MIMIC targets to your file.", "You can enter an organizational target in Mapping. It is labelled “User-provided target” and is not a benchmark."],
          steps: this.steps(false),
          log: this.log("Target status", metric, null, null, null, false),
          intentKey: "ws_target",
        });
      }
      stat = "within_target_share";
    }

    if (ranking || (compare && dimension) || (dimension && !filter)) {
      if (!dimension) {
        const dims = groupable(this.a, metric);
        dimension = [...dims].sort((x, y) => y.values.length - x.values.length)[0]?.key ?? null;
      }
      if (!dimension) return this.lookup(text, metric, stat ?? "tat_median_minutes", filter, contextUsed, causal);
      return this.compareAnswer(text, metric, stat ?? "tat_median_minutes", dimension, filter, ranking, contextUsed, causal);
    }
    return this.lookup(text, metric, stat ?? "tat_median_minutes", filter, contextUsed, causal);
  }

  private causalPoint(subject: string): string {
    return `${subject} This is an observed difference in your data; the file does not contain the information needed to determine its cause (for example staffing, workload or equipment), so no cause is stated.`;
  }

  private async lookup(text: string, metric: WorkspaceMetric, stat: StatKey, filter: Filter | null, contextUsed: boolean, causal: boolean): Promise<Answer> {
    const r = await this.a.query(metric.key, null, filter, { stats: ["tat_median_minutes", "tat_p90_minutes", "tat_mean_minutes", "workflow_count"] });
    const extra = stat === "within_target_share" || ["tat_min_minutes", "tat_max_minutes"].includes(stat) ? await this.a.query(metric.key, null, filter, { stats: [stat, "workflow_count"] }) : r;
    const row = extra.rows[0];
    const cell = row.values[stat];
    const ev: EvidenceObject[] = [];
    const e1 = this.evidence(extra, row, stat, "total", metric);
    if (e1) ev.push(e1);
    const companions: StatKey[] = stat === "workflow_count" ? ["tat_median_minutes"] : stat === "tat_median_minutes" ? ["tat_p90_minutes"] : stat === "within_target_share" ? ["tat_median_minutes"] : ["tat_median_minutes"];
    const groups: AnswerGroup[] = [this.group(row, stat, STATS[stat].display)];
    for (const c of companions) {
      if (c === stat) continue;
      const e = this.evidence(r, r.rows[0], c, "total", metric);
      if (e) {
        ev.push(e);
        groups.push(this.group(r.rows[0], c, STATS[c].display));
      }
    }
    const where = filter ? ` for ${this.a.dimension(filter.dimension)?.label} = ${this.valueLabel(filter)}` : "";
    const n = row.values.workflow_count?.value ?? 0;
    if (!cell || cell.value === null) {
      return this.base(text, "answer", `No eligible records were found for ${phrase(metric)}${where}.`, { classLabel: "Lookup", intentKey: "ws_lookup", steps: this.steps(true), log: this.log("Lookup", metric, stat, null, filter, contextUsed), contextUsed, ...this.remember({ metric: metric.key, stat, dimension: null, filter, intent: "lookup" }) });
    }
    const headline =
      stat === "workflow_count"
        ? `${fmtCount(cell.value)} ${WORKFLOWS[metric.workflow].unitPlural} were measured for ${phrase(metric)}${where}.`
        : stat === "within_target_share"
          ? `${cell.display} of records${where} are within the user-provided target of ${fmtCount(metric.target!)} min for ${phrase(metric)} (n = ${fmtCount(n)}).`
          : `The ${statWord(stat)} ${phrase(metric)}${where} is ${cell.display} (n = ${fmtCount(n)}).`;
    const points: string[] = [];
    if (cell.status === "below_display_min_n") points.push(`${UNSTABLE_MARK} Based on fewer records than the display minimum: treat as unstable.`);
    if (causal) points.push(this.causalPoint(""));
    return this.base(text, "answer", headline, {
      classLabel: "Lookup",
      intentKey: "ws_lookup",
      groups,
      evidence: ev,
      points,
      visual: stat === "within_target_share" ? "meter" : null,
      limitations: metric.limitations.slice(0, 2),
      interpretation: stat === "tat_median_minutes" ? "Half of the measured records took longer than the median and half took less." : stat === "tat_p90_minutes" ? "One in ten measured records took longer than the P90." : undefined,
      steps: this.steps(true),
      log: this.log("Lookup", metric, stat, null, filter, contextUsed),
      contextUsed,
      causal,
      statistic: stat,
      definition: metric.key,
      ...this.remember({ metric: metric.key, stat, dimension: null, filter, intent: "lookup" }),
    });
  }

  private async compareAnswer(text: string, metric: WorkspaceMetric, stat: StatKey, dimension: string, filter: Filter | null, ranking: "asc" | "desc" | null, contextUsed: boolean, causal: boolean): Promise<Answer> {
    const s: StatKey = stat === "workflow_count" ? "workflow_count" : stat;
    const r = await this.a.query(metric.key, dimension, filter && filter.dimension !== dimension ? filter : null, { stats: [s, "workflow_count"] });
    const dlabel = this.a.dimension(dimension)?.label ?? dimension;
    const rows = r.rows.filter((x) => x.values[s]?.value !== null && x.values[s]?.value !== undefined);
    if (!rows.length) return this.base(text, "answer", `No eligible records were found to compare by ${dlabel.toLowerCase()}.`, { classLabel: "Comparison", intentKey: "ws_compare", steps: this.steps(true), log: this.log("Comparison", metric, s, dimension, filter, contextUsed) });
    const sorted = [...rows].sort((a, b) => (ranking === "asc" ? a.values[s].value! - b.values[s].value! : b.values[s].value! - a.values[s].value!));
    const stable = sorted.filter((x) => x.values[s].status !== "below_display_min_n");
    const shown = sorted.slice(0, 12);
    const lab = (x: Row) => x.dimensions[dimension].label;
    const groups = shown.map((x) => this.group(x, s, lab(x)));
    const evidence = shown.map((x) => this.evidence(r, x, s, "row", metric)).filter((e): e is EvidenceObject => !!e);
    const statName = statWord(s);
    let headline: string;
    const points: string[] = [];
    if (ranking) {
      const lead = stable[0] ?? sorted[0];
      headline = `${lab(lead)} has the ${ranking === "desc" ? (s === "tat_median_minutes" || s === "tat_mean_minutes" ? "longest" : "highest") : (s === "tat_median_minutes" || s === "tat_mean_minutes" ? "shortest" : "lowest")} ${statName} ${phrase(metric)} by ${dlabel.toLowerCase()}: ${lead.values[s].display} (n = ${fmtCount(lead.values.workflow_count.value ?? 0)}).`;
      if (stable[0] && sorted[0] !== stable[0]) points.push(`${lab(sorted[0])} has a more extreme value (${sorted[0].values[s].display}) from fewer records than the display minimum, so it is not ranked first.`);
    } else {
      const hi = stable[0] ?? sorted[0];
      const lo = stable[stable.length - 1] ?? sorted[sorted.length - 1];
      headline = s === "workflow_count"
        ? `By ${dlabel.toLowerCase()}, ${lab(hi)} has the most records (${hi.values[s].display}).`
        : `By ${dlabel.toLowerCase()}, the ${statName} ${phrase(metric)} ranges from ${lo.values[s].display} (${lab(lo)}) to ${hi.values[s].display} (${lab(hi)}).`;
    }
    if (rows.length > shown.length) points.push(`${rows.length - shown.length} further groups are in the dashboard's detail table.`);
    if (sorted.some((x) => x.values[s].status === "below_display_min_n")) points.push(`${UNSTABLE_MARK} marks groups with fewer records than the display minimum.`);
    if (causal) points.push(this.causalPoint(`Groups differ in ${statName} ${metric.label}.`));
    return this.base(text, "answer", headline, {
      classLabel: ranking ? "Ranking" : "Comparison",
      intentKey: ranking ? "ws_ranking" : "ws_compare",
      groups,
      evidence,
      points,
      visual: s === "within_target_share" ? null : "bars",
      limitations: [metric.limitations[2], metric.limitations[0]],
      interpretation: "Each group's statistic is computed from that group's own records; a difference between groups is an association, not a cause.",
      steps: this.steps(true),
      log: this.log(ranking ? "Ranking" : "Comparison", metric, s, dimension, filter, contextUsed),
      contextUsed,
      causal,
      statistic: s,
      definition: metric.key,
      ...this.remember({ metric: metric.key, stat: s, dimension, filter, intent: ranking ? "ranking" : "compare" }),
    });
  }

  private async stageAnswer(text: string, causal: boolean): Promise<Answer> {
    const st = this.model.stages;
    const neck = bottleneck(st);
    if (!st || st.stages.length < 2) {
      return this.base(text, "decline", "Stage contribution needs at least three mapped workflow timestamps in sequence, so where time accumulates cannot be measured in this workspace.", { reason: "unavailable_metric", options: this.options(), steps: this.steps(false), log: this.log("Bottleneck", null, null, null, null, false) });
    }
    const groups: AnswerGroup[] = st.stages.map((s) => ({ label: s.label, value: s.share, unit: "share", display: `${fmtShare(s.share)} · mean ${fmtMinutes(s.meanMinutes)}`, n: st.completePaths }));
    const evidence: EvidenceObject[] = st.stages.map((s) => ({
      finding: `Share of path time for ${s.label}: ${fmtShare(s.share)}`,
      metric: `${s.metric}.stage_share_of_path_time`,
      value: s.share,
      display: fmtShare(s.share),
      unit: "share",
      comparison: null,
      dimensions: { stage: s.label },
      dimension_values: { stage: s.metric },
      filters: {},
      sample_size: st.completePaths,
      stability: st.completePaths < 20 ? "unstable_small_n" : "ok",
      scope: "row",
      quality_context: null,
      limitations: ["Only complete paths (every consecutive stage measurable and in order) are included.", "Shares are time-weighted; they show where time is spent, not why."],
      data_tier: WORKSPACE_TIER,
      source_query_id: "workspace:stages",
    }));
    // The same rule and wording as the stage chart's "Interpret this chart" panel.
    const units = WORKFLOWS[this.model.workflow].unitPlural;
    const sr = stageResult(st, this.model.primary.key);
    const interp = interpretVisual(
      { key: "stages", title: "Where workflow time accumulates", visual: "stage_bar", question: "", why: "", note: null, result: sr },
      { tier: "workspace", targetName: "user-provided target", unitPlural: units, reliability: workspaceReliability(this.model, units), totals: null },
    );
    const headline = interp?.finding.text ?? (neck ? `${neck.label} takes the largest share of measured time.` : "Too few complete paths to name one stage as the largest.");
    return this.base(text, "answer", headline, {
      classLabel: "Bottleneck",
      intentKey: "ws_bottleneck",
      groups,
      evidence,
      visual: "stages",
      points: [...(interp?.decision_consideration ? [interp.decision_consideration.text] : []), ...(causal ? [this.causalPoint("A stage taking a large share of time shows where time is spent.")] : [])],
      interpretation: "Shares are each stage's total time divided by the total time of all complete paths.",
      limitations: ["Only complete paths are included; records missing any stage timestamp are left out of this view."],
      steps: this.steps(true),
      log: this.log("Bottleneck", null, null, null, null, false),
      causal,
    });
  }

  /** Interpretation intents: the Executive Summary of the asked (or last, or primary) measure. */
  private async interpretAnswer(text: string, q: string, intent: InterpretIntent): Promise<Answer> {
    const metric = this.metricFor(q).metric ?? (this.context ? this.a.metric(this.context.metric) : this.model.primary);
    const filter = this.filterFor(q);
    const sum = await executiveSummary(this.a, metric.key, filter);
    const nonPrimary = sum.findings.filter((f) => f.kind !== "primary");
    const where = sum.filter ? ` (${sum.filter.label} = ${sum.filter.value})` : "";
    let headline: string;
    let points: string[];
    let chosen = sum.findings;
    let note: string;
    if (intent === "important") {
      const f = nonPrimary[0] ?? sum.findings[0];
      chosen = f ? [f] : [];
      headline = f ? f.statement.text : `No finding meets the evidence rules for ${phrase(metric)}${where}.`;
      points = f ? [`Consideration: ${f.consideration.text}`] : [];
      note = "The most important finding is the first finding after the headline in the Executive Summary's fixed order: largest group difference, largest stage share, target, data quality, upper tail. It is not chosen by how striking it is.";
    } else if (intent === "attention") {
      chosen = nonPrimary;
      headline = nonPrimary.length ? `${nonPrimary.length} finding${nonPrimary.length === 1 ? " meets" : "s meet"} the evidence rules for ${phrase(metric)}${where}:` : `Beyond the headline, no finding meets the evidence rules for ${phrase(metric)}${where}.`;
      points = nonPrimary.map((f) => `${f.heading}: ${f.statement.text}`);
      note = sum.rules;
    } else if (intent === "leadership") {
      const acts = sum.findings.filter((f) => f.decision_category !== "monitor");
      chosen = acts.length ? acts : sum.findings;
      headline = `Decision considerations for ${phrase(metric)}${where}, from the Executive Summary findings:`;
      points = [...new Set(chosen.map((f) => f.consideration.text))];
      note = "Considerations are limited to investigate, compare, monitor, validate and review actions; H-Analyze does not prescribe staffing or clinical changes.";
    } else {
      headline = `${intent === "chart" ? "To interpret one chart, use “Interpret this chart” on its card. " : ""}Executive summary of ${phrase(metric)}${where}: ${sum.findings.length} finding${sum.findings.length === 1 ? "" : "s"} selected by fixed rules.`;
      points = sum.findings.map((f) => `${f.heading}: ${f.statement.text}`);
      note = sum.rules;
    }
    if (sum.shortfall && intent === "interpret") points.push(sum.shortfall);
    const sts = chosen.flatMap((f) => [f.statement, f.consideration]);
    return this.base(text, "answer", headline, {
      classLabel: "Interpretation",
      intentKey: `ws_interpret_${intent}`,
      points,
      evidence: statementEvidence(sts, WORKSPACE_TIER, sum.evidence),
      metadata: [{ label: "Data reliability", value: sum.reliability.summary, source: "workspace quality summary (documented thresholds)" }],
      interpretation: note,
      limitations: sum.limitations,
      steps: INTERPRET_STEPS,
      log: this.log(`Interpretation: ${intent}`, metric, null, null, filter, false),
      definition: metric.key,
      ...this.remember({ metric: metric.key, stat: "tat_median_minutes", dimension: null, filter, intent: "interpret" }),
    });
  }

  private qualityAnswer(text: string): Answer {
    const q = this.model.quality;
    const top = q.reasons.filter((r) => r.action !== "not_applicable").slice(0, 6);
    return this.base(text, "answer", `Of ${fmtCount(q.sourceRows)} source rows, ${fmtCount(q.ready)} are ready for analysis, ${fmtCount(q.flagged)} are flagged for review and ${fmtCount(q.excluded)} are excluded from ${phrase(this.model.primary)}.`, {
      classLabel: "Data quality",
      intentKey: "ws_quality",
      points: top.map((r) => `${r.label}: ${fmtCount(r.rows)} row${r.rows === 1 ? "" : "s"} (${r.action === "flagged" ? "flagged, kept" : "excluded"}${r.scope === "measure" ? " from the measures that need it" : ""}).`),
      metadata: [
        { label: "Source rows", value: fmtCount(q.sourceRows), source: "workspace quality summary" },
        { label: "Ready", value: fmtCount(q.ready), source: "workspace quality summary" },
        { label: "Flagged for review", value: fmtCount(q.flagged), source: "workspace quality summary" },
        { label: "Excluded", value: fmtCount(q.excluded), source: "workspace quality summary" },
      ],
      interpretation: "No row was removed silently: every exclusion and flag has a reason, and ready + flagged + excluded equals the source rows.",
      steps: this.steps(false),
      log: this.log("Data quality", null, null, null, null, false),
    });
  }

  private methodAnswer(text: string): Answer {
    const m = this.model;
    const p = m.primary;
    return this.base(text, "answer", `${p.label} is measured from your mapped ${p.startLabel.toLowerCase()} and ${p.endLabel.toLowerCase()} timestamps; median and P90 are computed from each group's own records.`, {
      classLabel: "Methodology",
      intentKey: "ws_method",
      points: [
        `Workflow: ${WORKFLOWS[m.workflow].label}; one record is ${WORKFLOWS[m.workflow].grain}.`,
        `Source: ${this.info.sourceLabel}, processed locally in this browser.`,
        ...this.info.mapping.map((x) => `“${x.column}” → ${x.meaning}`),
        `Measures: ${m.metrics.map((x) => x.label).join("; ")}.`,
        "Rows missing a timestamp, with unreadable timestamps or with the end before the start are excluded from the measures that need them; exact duplicates and conflicting workflow keys are excluded entirely.",
      ],
      metadata: m.metrics.slice(0, 6).map((x) => ({ label: x.label, value: `${fmtCount(x.eligible)} eligible of ${fmtCount(x.population)}${x.target !== null ? ` · user-provided target ${fmtCount(x.target)} min` : ""}`, source: "workspace metric registry" })),
      steps: this.steps(false),
      log: this.log("Methodology", null, null, null, null, false),
    });
  }
}
