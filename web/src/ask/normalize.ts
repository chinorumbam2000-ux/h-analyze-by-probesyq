// Question normalisation, plural folding, typo distance and the compiled lexicon.
// Mirrors h_analyze.analytics.ask.normalize (lower case, "&" -> and, "%" -> percent,
// punctuation -> space), then folds simple plurals so phrases are written once.
import type { Lexicon } from "./types";

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/%/g, " percent ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Simple plural folding: categories -> category, stays -> stay (not status, analysis, less). */
export function fold(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.length > 3 && word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

export function tokens(text: string): string[] {
  const n = normalize(text);
  return n ? n.split(" ").map(fold) : [];
}

/** Optimal string alignment distance (Damerau-Levenshtein with adjacent transpositions). */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

/** A phrase match target: a concept key, or a dimension value "value:<dimension>:<code>". */
export type Target = string;

export interface CompiledLexicon {
  lexicon: Lexicon;
  phrases: Map<string, Set<Target>>;
  maxLen: number;
  /** Vocabulary words (5+ letters) and the targets of the phrases they appear in. */
  vocabulary: Map<string, Set<Target>>;
  noCorrect: Set<string>;
  followups: string[][];
}

export function valueTarget(dimension: string, code: string): Target {
  return `value:${dimension}:${code}`;
}

export function compileLexicon(lexicon: Lexicon): CompiledLexicon {
  const phrases = new Map<string, Set<Target>>();
  const vocabulary = new Map<string, Set<Target>>();
  let maxLen = 1;
  const add = (phrase: string, target: Target) => {
    const t = tokens(phrase);
    if (!t.length) return;
    const key = t.join(" ");
    if (!phrases.has(key)) phrases.set(key, new Set());
    phrases.get(key)!.add(target);
    maxLen = Math.max(maxLen, t.length);
    for (const w of t) {
      if (w.length < 5 || /\d/.test(w)) continue;
      if (!vocabulary.has(w)) vocabulary.set(w, new Set());
      vocabulary.get(w)!.add(target);
    }
  };
  for (const [key, c] of Object.entries(lexicon.concepts)) for (const p of c.phrases) add(p, key);
  for (const [dim, codes] of Object.entries(lexicon.values ?? {})) {
    for (const [code, words] of Object.entries(codes)) for (const w of words) add(w, valueTarget(dim, code));
  }
  return {
    lexicon,
    phrases,
    maxLen,
    vocabulary,
    noCorrect: new Set((lexicon.no_correct ?? []).map((w) => fold(normalize(w)))),
    followups: (lexicon.followups ?? []).map((f) => tokens(f)).sort((a, b) => b.length - a.length),
  };
}

/**
 * Correct one word to a vocabulary word when that is safe: 5+ letters, not a common word,
 * at most one edit away (two for 8+ letters), and every closest candidate means the same thing.
 * Returns null when no safe correction exists.
 */
export function correctWord(word: string, lex: CompiledLexicon): string | null {
  if (word.length < 5 || /\d/.test(word) || lex.vocabulary.has(word) || lex.noCorrect.has(word)) return null;
  const max = word.length >= 8 ? 2 : 1;
  let best = max + 1;
  let found: string[] = [];
  for (const v of lex.vocabulary.keys()) {
    if (Math.abs(v.length - word.length) > max) continue;
    const d = editDistance(word, v, max);
    if (d < best) {
      best = d;
      found = [v];
    } else if (d === best) found.push(v);
  }
  if (best > max || !found.length) return null;
  const meaning = (w: string) => [...lex.vocabulary.get(w)!].sort().join("|");
  const first = meaning(found[0]);
  return found.every((w) => meaning(w) === first) ? found[0] : null;
}
