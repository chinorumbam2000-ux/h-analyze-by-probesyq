// Helpers for the Ask H-Analyze tests: the registry straight from analytics/ask/*.yml (no data
// needed) and a provider that reads the generated snapshot in web/public/data from disk.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import type { Answer } from "../../src/ask/compose";
import { StaticSnapshotProvider } from "../../src/data/provider";
import type { AskRegistry } from "../../src/ask/types";

const repo = resolve(process.cwd(), "..");
export const askDir = resolve(repo, "analytics/ask");
export const dataDir = resolve(process.cwd(), "public/data");
export const hasAskSnapshot = existsSync(resolve(dataDir, "ask/registry.json"));

const yml = (name: string) => parse(readFileSync(resolve(askDir, name), "utf-8"));

/** Mirrors h_analyze.analytics.ask.load_ask (without the export-time evidence index). */
export function askFromYaml(): AskRegistry {
  const lexicon = yml("lexicon.yml");
  const analytic = yml("intents.yml");
  const knowledge = yml("knowledge.yml");
  return {
    format: "h-analyze-ask-registry",
    format_version: 1,
    classes: analytic.classes ?? {},
    starters: analytic.starters ?? [],
    lexicon: { concepts: lexicon.concepts, values: lexicon.values, followups: lexicon.followups, no_correct: lexicon.no_correct },
    intents: [...(analytic.intents ?? []), ...(knowledge.intents ?? [])],
    responses: knowledge.responses ?? {},
    evidence_files: {},
    page_filters: {},
  };
}

export interface Expect {
  kind: "answer" | "clarify" | "decline";
  intent?: string;
  intent_any?: string[];
  statistic?: string;
  definition?: string;
  evidence?: { metric: string; group?: string; display?: string }[];
  top?: string;
  withheld?: string[];
  reason?: string;
  options?: string[];
  corrected?: string[];
  causal?: boolean;
  context?: boolean;
}

export interface GoldenCase {
  q?: string;
  category: string;
  expect?: Expect;
  conversation?: { q: string; expect: Expect }[];
}

export function goldenCases(): GoldenCase[] {
  return yml("golden_questions.yml").cases as GoldenCase[];
}

/**
 * The snapshot on disk. With `yamlRegistry`, the intent registry is the current YAML with the
 * snapshot's evidence index, so registry edits can be tested without re-exporting (the
 * "published registry matches the YAML" test catches a stale snapshot).
 */
export function fileProvider(yamlRegistry = true): StaticSnapshotProvider {
  return new StaticSnapshotProvider("", async (url: string) => {
    const path = resolve(dataDir, url);
    if (!existsSync(path)) return new Response("missing", { status: 404 });
    let body = readFileSync(path, "utf-8");
    if (yamlRegistry && url === "ask/registry.json") {
      const published = JSON.parse(body) as AskRegistry;
      body = JSON.stringify({ ...askFromYaml(), evidence_files: published.evidence_files, page_filters: published.page_filters });
    }
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  });
}

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
/** Structural counts the composer may state (how many groups are listed or withheld), never values. */
const STRUCTURAL = [/Showing \d+ of \d+ groups/g, /\d+ hour cells are withheld/g, /\d+ withheld cells?/g];
const LABEL_TOKENS = /\b(?:P(?:10|25|50|75|90)s?|ADR-\d{3}|ESI \d|Hour \d{1,2}|\d{1,2}:\d{2})\b/g;

/** Numbers in the answer's text that are not an evidence display, an n, a target or a metadata value. */
export function ungroundedNumbers(a: Answer): string[] {
  const allowed = new Set<string>();
  const add = (s: string | null | undefined) => {
    for (const m of (s ?? "").match(NUMBER) ?? []) allowed.add(m);
  };
  for (const e of a.evidence) {
    add(e.display);
    add(e.sample_size.toLocaleString("en-US"));
    add(String(e.sample_size));
    if (e.comparison?.threshold !== null && e.comparison?.threshold !== undefined) add(e.comparison.threshold.toLocaleString("en-US"));
    for (const l of Object.values(e.dimensions)) add(l);
  }
  for (const m of a.metadata) add(m.value);
  add(a.question);
  for (const g of a.groups) add(g.label);
  for (const w of a.withheld) add(w);
  let text = [a.headline, ...a.points, ...a.groups.map((g) => `${g.display} ${g.target ?? ""}`)].join(" \n ");
  for (const re of [...STRUCTURAL, LABEL_TOKENS]) text = text.replace(re, " ");
  return (text.match(NUMBER) ?? []).filter((n) => !allowed.has(n));
}
