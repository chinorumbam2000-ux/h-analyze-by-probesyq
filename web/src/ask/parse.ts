// Deterministic question parser: normalise -> correct modest typos -> longest phrase match ->
// concepts (with implications and context-dependent words resolved). It never invents a concept:
// everything it returns is a key of the published lexicon (analytics/ask/lexicon.yml).
import type { CompiledLexicon, Target } from "./normalize";
import { correctWord, tokens } from "./normalize";

export interface ValueHit {
  dimension: string;
  code: string;
  phrase: string;
}

export interface ParsedQuestion {
  text: string;
  tokens: string[];
  /** concept key -> true when written in the question, false when implied. */
  concepts: Map<string, boolean>;
  values: ValueHit[];
  /** Words the question used that matched no phrase (used for row-label matching). */
  rest: string[];
  recognized: { phrase: string; targets: string[] }[];
  corrections: { from: string; to: string }[];
  guards: Set<string>;
  unsupported: string[];
  followup: boolean;
}

export const GUARDS = ["clinical", "patient_level", "sql", "reveal", "calendar"] as const;

function matchPhrases(toks: string[], lex: CompiledLexicon) {
  const hits: { phrase: string; targets: Set<Target>; start: number; len: number }[] = [];
  const used = new Array<boolean>(toks.length).fill(false);
  let i = 0;
  while (i < toks.length) {
    let matched = false;
    for (let len = Math.min(lex.maxLen, toks.length - i); len >= 1; len--) {
      const phrase = toks.slice(i, i + len).join(" ");
      const targets = lex.phrases.get(phrase);
      if (targets) {
        hits.push({ phrase, targets, start: i, len });
        for (let k = i; k < i + len; k++) used[k] = true;
        i += len;
        matched = true;
        break;
      }
    }
    if (!matched) i++;
  }
  return { hits, used };
}

export function parseQuestion(text: string, lex: CompiledLexicon): ParsedQuestion {
  const original = tokens(text);
  // Typo correction, kept only where the corrected word then belongs to a matched phrase.
  const candidate = original.map((w) => correctWord(w, lex) ?? w);
  const first = matchPhrases(candidate, lex);
  const toks = candidate.map((w, i) => (w !== original[i] && !first.used[i] ? original[i] : w));
  const { hits, used } = matchPhrases(toks, lex);
  const corrections = toks.flatMap((w, i) => (w !== original[i] && used[i] ? [{ from: original[i], to: w }] : []));

  const concepts = new Map<string, boolean>();
  const values: ValueHit[] = [];
  for (const h of hits) {
    for (const t of h.targets) {
      if (t.startsWith("value:")) {
        const [, dimension, ...rest] = t.split(":");
        const code = rest.join(":");
        if (!values.some((v) => v.dimension === dimension && v.code === code)) values.push({ dimension, code, phrase: h.phrase });
      } else concepts.set(t, true);
    }
  }
  const cdefs = lex.lexicon.concepts;
  // A value implies its dimension.
  for (const v of values) if (cdefs[v.dimension] && !concepts.has(v.dimension)) concepts.set(v.dimension, false);
  expand(concepts, lex);
  // Context-dependent words ("priority", "department") resolve on the domains present.
  for (const [key, explicit] of [...concepts]) {
    const r = cdefs[key]?.resolve;
    if (!r) continue;
    concepts.delete(key);
    const dom = Object.keys(r).find((d) => d !== "default" && concepts.has(d));
    const target = dom ? r[dom] : r.default;
    if (target && target !== "none" && !concepts.has(target)) concepts.set(target, explicit);
  }
  expand(concepts, lex);

  const guards = new Set<string>();
  const unsupported: string[] = [];
  for (const k of concepts.keys()) {
    const cat = cdefs[k]?.category;
    if (cat === "guard") guards.add(k);
    if (cat === "unsupported") unsupported.push(k);
  }
  const followup = lex.followups.some((f) => f.length <= toks.length && f.every((w, i) => toks[i] === w));
  return {
    text,
    tokens: toks,
    concepts,
    values,
    rest: toks.filter((_, i) => !used[i]),
    recognized: hits.map((h) => ({ phrase: h.phrase, targets: [...h.targets] })),
    corrections,
    guards,
    unsupported,
    followup,
  };
}

/** Add implied concepts (transitively); implied concepts never override explicit ones. */
export function expand(concepts: Map<string, boolean>, lex: CompiledLexicon): void {
  const queue = [...concepts.keys()];
  while (queue.length) {
    const k = queue.shift()!;
    for (const imp of lex.lexicon.concepts[k]?.implies ?? []) {
      if (!concepts.has(imp)) {
        concepts.set(imp, false);
        queue.push(imp);
      }
    }
  }
}

export function category(lex: CompiledLexicon, concept: string): string | undefined {
  return lex.lexicon.concepts[concept]?.category;
}

/** Domains present (explicit or implied). */
export function domains(concepts: Map<string, boolean>, lex: CompiledLexicon): string[] {
  return [...concepts.keys()].filter((k) => category(lex, k) === "domain" && k !== "ed_entity");
}
