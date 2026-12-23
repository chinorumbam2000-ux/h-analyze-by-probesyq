// From a parsed question to an interpretation: a decline, a clarification, or ONE registered
// intent with its statistic, TAT definition, filter and groups. Every component is a key of the
// published registry; nothing here can name a metric the registry does not hold.
import type { CompiledLexicon } from "./normalize";
import type { ParsedQuestion, ValueHit } from "./parse";
import { category, domains, expand } from "./parse";
import type { AskRegistry, Intent } from "./types";

/** Session context of the previous answered question (memory only). */
export interface AskContext {
  intent: string;
  concepts: Map<string, boolean>;
  values: ValueHit[];
  statistic: string | null;
  definition: string | null;
  groups: string[];
  hadWithheld: boolean;
}

export interface Candidate {
  intent: Intent;
  score: number;
}

export type Interpretation =
  | { kind: "decline"; reason: string; topic?: string; parsed: ParsedQuestion; contextUsed: false }
  | { kind: "clarify"; options: Intent[]; parsed: ParsedQuestion; contextUsed: boolean; relaxed: boolean }
  | {
      kind: "answer";
      intent: Intent;
      parsed: ParsedQuestion;
      concepts: Map<string, boolean>;
      values: ValueHit[];
      statistic: string;
      /** The statistic asked for when the intent does not publish it (e.g. mean). */
      unavailableStatistic: string | null;
      definition: string | null;
      /** A page-filter slice of the source visual answers the question ("... for STAT"). */
      filter: ValueHit | null;
      /** Values on the intent's grouping dimension (row lookup or a named comparison). */
      groupValues: ValueHit[];
      direction: "desc" | "asc" | null;
      causal: boolean;
      unsupported: string[];
      contextUsed: boolean;
      candidates: Candidate[];
    };

const REPLACED_ON_FOLLOWUP = new Set(["statistic", "definition", "dimension", "direction", "target"]);
const ANCHOR_CATEGORIES = new Set(["topic", "guard", "unsupported"]);
const ANCHOR_CUES = new Set(["quality", "exclusion", "reconcile", "method"]);
/** Statistic-like measures a question can ask for ("what share ...", "how complete ..."). */
const STAT_MEASURES = new Set(["share", "completeness", "attribution"]);
const NON_CAUSAL_CLASSES = new Set(["data_quality", "coverage", "methodology"]);

function has(c: Map<string, boolean>, k: string) {
  return c.has(k);
}

function weight(c: Map<string, boolean>, k: string) {
  return c.get(k) ? 1 : 0.6;
}

/** Statistic concepts the question asks for, in question order. */
export function requestedStatistics(concepts: Map<string, boolean>, lex: CompiledLexicon): string[] {
  return [...concepts]
    .filter(([k, explicit]) => explicit && (category(lex, k) === "statistic" || STAT_MEASURES.has(k)))
    .map(([k]) => k);
}

function requestedDefinitions(concepts: Map<string, boolean>, lex: CompiledLexicon): string[] {
  return [...concepts].filter(([k, explicit]) => explicit && category(lex, k) === "definition").map(([k]) => k);
}

function absorbed(intent: Intent, v: ValueHit) {
  return (intent.absorbs ?? []).includes(`${v.dimension}:${v.code}`);
}

function explains(intent: Intent, dim: string) {
  return dim === intent.dimension || dim === intent.group_dimension || (intent.filters ?? []).includes(dim);
}

export function scoreIntent(
  intent: Intent,
  concepts: Map<string, boolean>,
  values: ValueHit[],
  lex: CompiledLexicon,
  relaxDomains = false,
): number | null {
  const m = intent.match;
  for (const c of m.not ?? []) if (has(concepts, c)) return null;
  let score = 0;
  for (const c of m.all ?? []) {
    if (relaxDomains && category(lex, c) === "domain") continue;
    if (!has(concepts, c)) return null;
    score += weight(concepts, c);
  }
  for (const group of m.any ?? []) {
    const present = group.filter((c) => has(concepts, c));
    if (!present.length) return null;
    score += Math.max(...present.map((c) => weight(concepts, c)));
  }
  for (const c of m.prefer ?? []) if (has(concepts, c)) score += 0.3;

  if (intent.dimension) score += has(concepts, intent.dimension) ? 1 : -0.75;
  if (intent.group_dimension && has(concepts, intent.group_dimension)) score += 0.5;
  const dimsInQuestion = [...concepts.keys()].filter((k) => category(lex, k) === "dimension");
  for (const d of dimsInQuestion) {
    if (explains(intent, d)) continue;
    const vs = values.filter((v) => v.dimension === d);
    if (vs.length && vs.every((v) => absorbed(intent, v))) continue;
    score -= 1.5;
  }
  for (const v of values) if (!explains(intent, v.dimension) && !absorbed(intent, v)) score -= 1.5;

  if (intent.template !== "knowledge") {
    for (const s of requestedStatistics(concepts, lex)) {
      if (intent.statistics?.[s]) score += 0.5;
      else if (s === "mean" && intent.statistics?.median) score -= 0.25;
      else score -= 1;
    }
    for (const d of requestedDefinitions(concepts, lex)) score += intent.definitions?.[d] ? 1 : -1.5;
  }
  return score;
}

function isFollowup(parsed: ParsedQuestion, lex: CompiledLexicon): boolean {
  if (parsed.followup) return true;
  if (parsed.tokens.length > 7 || domains(parsed.concepts, lex).length) return false;
  const anchored = [...parsed.concepts.keys()].some(
    (k) => ANCHOR_CATEGORIES.has(category(lex, k) ?? "") || ANCHOR_CUES.has(k),
  );
  return !anchored;
}

/** Merge a follow-up with the previous question: new concepts replace old ones of the same kind. */
export function mergeContext(parsed: ParsedQuestion, ctx: AskContext | null, lex: CompiledLexicon) {
  if (!ctx || !isFollowup(parsed, lex)) return { concepts: parsed.concepts, values: parsed.values, used: false };
  const merged = new Map(ctx.concepts);
  let values = [...ctx.values];
  const newCats = new Set(
    [...parsed.concepts].filter(([, e]) => e).map(([k]) => category(lex, k) ?? ""),
  );
  const newHasDimOrValue = parsed.values.length > 0 || [...parsed.concepts.keys()].some((k) => category(lex, k) === "dimension");
  for (const k of [...merged.keys()]) {
    const cat = category(lex, k) ?? "";
    if (REPLACED_ON_FOLLOWUP.has(cat) && (newCats.has(cat) || (cat === "dimension" && newHasDimOrValue))) merged.delete(k);
  }
  if (newHasDimOrValue) values = [];
  // A new domain drops the old domain and everything that implied it.
  const newDomains = domains(parsed.concepts, lex);
  const oldDomains = domains(ctx.concepts, lex).filter((d) => !newDomains.includes(d));
  if (newDomains.length && oldDomains.length) {
    const implies = (k: string, seen = new Set<string>()): string[] => {
      if (seen.has(k)) return [];
      seen.add(k);
      const direct = lex.lexicon.concepts[k]?.implies ?? [];
      return [...direct, ...direct.flatMap((d) => implies(d, seen))];
    };
    for (const k of [...merged.keys()]) {
      if (oldDomains.includes(k) || implies(k).some((d) => oldDomains.includes(d)) || k === "ed_entity") merged.delete(k);
    }
    values = values.filter((v) => !implies(v.dimension).some((d) => oldDomains.includes(d)));
  }
  for (const [k, e] of parsed.concepts) if (e || !merged.has(k)) merged.set(k, e);
  expand(merged, lex);
  return { concepts: merged, values: [...values, ...parsed.values], used: true };
}

function rank(intents: Intent[], concepts: Map<string, boolean>, values: ValueHit[], lex: CompiledLexicon, relax = false): Candidate[] {
  const out: Candidate[] = [];
  for (const intent of intents) {
    const score = scoreIntent(intent, concepts, values, lex, relax);
    if (score !== null) out.push({ intent, score });
  }
  return out.sort((a, b) => b.score - a.score);
}

function chooseStatistic(intent: Intent, concepts: Map<string, boolean>, values: ValueHit[], lex: CompiledLexicon) {
  const stats = intent.statistics ?? {};
  const requested = requestedStatistics(concepts, lex);
  // "How many" is the weakest signal: a named statistic, a statistic-bearing concept of the
  // intent ("laboratory" for ED lab coverage) or a value ("admitted" -> admitted share) wins.
  for (const s of requested) if (s !== "count_stat" && stats[s]) return { statistic: s, unavailable: null };
  for (const k of Object.keys(stats)) if (k !== "count_stat" && concepts.get(k)) return { statistic: k, unavailable: null };
  for (const v of values) {
    const s = intent.value_statistics?.[`${v.dimension}:${v.code}`];
    if (s) return { statistic: s, unavailable: null };
  }
  if (requested.includes("count_stat") && stats.count_stat) return { statistic: "count_stat", unavailable: null };
  const missing = requested.find((s) => !stats[s] && s !== "count_stat") ?? null;
  return { statistic: intent.default_statistic ?? Object.keys(stats)[0], unavailable: missing };
}

function chooseDefinition(intent: Intent, concepts: Map<string, boolean>): string | null {
  const defs = intent.definitions ?? {};
  for (const k of Object.keys(defs)) if (concepts.has(k)) return k;
  if (intent.default_definition !== undefined) return intent.default_definition;
  const keys = Object.keys(defs);
  return keys.length === 1 ? keys[0] : null;
}

function direction(concepts: Map<string, boolean>, intent: Intent): "desc" | "asc" | null {
  const durationLike = Object.values(intent.statistics ?? {}).some((m) => m.endsWith("_minutes"));
  if (concepts.has("asc")) return "asc";
  if (concepts.has("desc")) return "desc";
  if (concepts.has("good")) return durationLike ? "asc" : "desc";
  if (concepts.has("bad")) return durationLike ? "desc" : "asc";
  return null;
}

/** The context an answered question leaves for a follow-up. */
export function contextFrom(interp: Extract<Interpretation, { kind: "answer" }>, groups: string[] = [], hadWithheld = false): AskContext {
  return {
    intent: interp.intent.key,
    concepts: interp.concepts,
    values: interp.values,
    statistic: interp.statistic,
    definition: interp.definition,
    groups,
    hadWithheld,
  };
}

export const CLARIFY_MARGIN = 0.5;

export function interpret(parsed: ParsedQuestion, reg: AskRegistry, lex: CompiledLexicon, ctx: AskContext | null): Interpretation {
  const g = parsed.guards;
  if (g.has("clinical")) return { kind: "decline", reason: "clinical", parsed, contextUsed: false };
  if (g.has("patient_level")) return { kind: "decline", reason: "patient_level", parsed, contextUsed: false };
  if (g.has("sql")) return { kind: "decline", reason: "sql", parsed, contextUsed: false };
  if (g.has("reveal") && (parsed.concepts.has("disclosure") || ctx?.hadWithheld)) {
    return { kind: "decline", reason: "reveal", parsed, contextUsed: false };
  }
  if (g.has("calendar")) return { kind: "decline", reason: "calendar", parsed, contextUsed: false };

  const causal = parsed.concepts.has("why");
  const { concepts, values, used } = mergeContext(parsed, ctx, lex);
  if (parsed.unsupported.length && !causal) {
    const label = lex.lexicon.concepts[parsed.unsupported[0]]?.label ?? parsed.unsupported[0];
    return { kind: "decline", reason: "unsupported", topic: label, parsed, contextUsed: false };
  }

  let candidates = rank(reg.intents, concepts, values, lex);
  let relaxed = false;
  if (!candidates.length && !domains(concepts, lex).length) {
    candidates = rank(reg.intents, concepts, values, lex, true);
    relaxed = candidates.length > 0;
  }
  if (!candidates.length) {
    if (parsed.unsupported.length) {
      const label = lex.lexicon.concepts[parsed.unsupported[0]]?.label ?? parsed.unsupported[0];
      return { kind: "decline", reason: "unsupported", topic: label, parsed, contextUsed: false };
    }
    const recognized = [...parsed.concepts.keys()].filter((k) => !["rank", "compare", "method"].includes(k));
    return { kind: "decline", reason: recognized.length || parsed.values.length ? "not_understood" : "out_of_scope", parsed, contextUsed: false };
  }
  const top = candidates[0];
  const close = candidates.filter((c) => top.score - c.score < CLARIFY_MARGIN);
  if (relaxed ? candidates.length > 1 : close.length > 1) {
    const pool = relaxed ? candidates : close;
    const options: Intent[] = [];
    for (const c of pool) if (options.length < 4 && !options.some((o) => o.key === c.intent.key)) options.push(c.intent);
    return { kind: "clarify", options, parsed, contextUsed: used, relaxed };
  }

  const intent = top.intent;
  const { statistic, unavailable } = chooseStatistic(intent, concepts, values, lex);
  const definition = chooseDefinition(intent, concepts);
  const groupValues = intent.dimension ? values.filter((v) => v.dimension === intent.dimension) : [];
  const filter = intent.via_slices
    ? null
    : (values.find((v) => (intent.filters ?? []).includes(v.dimension) && v.dimension !== intent.dimension) ?? null);
  return {
    kind: "answer",
    intent,
    parsed,
    concepts,
    values,
    statistic,
    unavailableStatistic: unavailable,
    definition,
    filter,
    groupValues,
    direction: direction(concepts, intent),
    // "Why" asks for a cause only of an observed difference; "why excluded" is a data-quality question.
    causal: (causal && !NON_CAUSAL_CLASSES.has(intent.class)) || intent.template === "chart_only",
    unsupported: parsed.unsupported,
    contextUsed: used,
    candidates,
  };
}
