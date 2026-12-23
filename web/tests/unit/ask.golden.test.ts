// Golden questions (analytics/ask/golden_questions.yml). Two levels:
//  - interpretation: intent, statistic, definition, decline reason, clarification options and
//    typo corrections, straight from the YAML registry (always runs, no data needed);
//  - evidence: cited evidence objects, top group, withheld groups, causality guardrail and the
//    no-ungrounded-number rule, against the generated snapshot (skipped when it is absent).
// Prose is never pinned.
import { describe, expect, it } from "vitest";
import type { Answer } from "../../src/ask/compose";
import { AskEngine } from "../../src/ask/engine";
import { compileLexicon } from "../../src/ask/normalize";
import { parseQuestion } from "../../src/ask/parse";
import type { AskContext, Interpretation } from "../../src/ask/resolve";
import { contextFrom, interpret } from "../../src/ask/resolve";
import type { AskRegistry } from "../../src/ask/types";
import type { Expect } from "./askFixtures";
import { askFromYaml, fileProvider, goldenCases, hasAskSnapshot, ungroundedNumbers } from "./askFixtures";

const ask = askFromYaml();
const lex = compileLexicon(ask.lexicon);
const cases = goldenCases();
const single = cases.filter((c) => c.q);
const conversations = cases.filter((c) => c.conversation);

function checkInterpretation(i: Interpretation, e: Expect) {
  expect(i.kind).toBe(e.kind);
  if (e.reason) expect(i.kind === "decline" && i.reason).toBe(e.reason);
  if (e.options) expect(i.kind === "clarify" && i.options.map((o) => o.key).sort()).toEqual([...e.options].sort());
  if (e.corrected) expect(i.parsed.corrections.map((c) => c.from).sort()).toEqual([...e.corrected].sort());
  if (i.kind !== "answer") return;
  if (e.intent) expect(i.intent.key).toBe(e.intent);
  if (e.intent_any) expect(e.intent_any).toContain(i.intent.key);
  if (e.statistic) expect(i.statistic).toBe(e.statistic);
  if (e.definition) expect(i.definition).toBe(e.definition);
  if (e.context) expect(i.contextUsed).toBe(true);
  if (e.causal) expect(i.causal).toBe(true);
}

function checkAnswer(a: Answer, e: Expect) {
  expect(a.kind).toBe(e.kind);
  for (const ev of e.evidence ?? []) {
    const hit = a.evidence.find(
      (x) =>
        x.metric === ev.metric &&
        (ev.group === undefined || Object.values(x.dimensions).join(" · ") === ev.group) &&
        (ev.display === undefined || x.display === ev.display),
    );
    expect(hit, `evidence ${JSON.stringify(ev)} in ${JSON.stringify(a.evidence.map((x) => [x.metric, x.dimensions, x.display]))}`).toBeTruthy();
  }
  if (e.top) expect(a.groups[0]?.label).toBe(e.top);
  for (const w of e.withheld ?? []) {
    expect(a.withheld).toContain(w);
    // A withheld group is never cited and never ranked.
    expect(a.evidence.some((x) => Object.values(x.dimensions).join(" · ") === w)).toBe(false);
    expect(a.groups.some((g) => g.label === w)).toBe(false);
  }
  if (e.causal) expect(a.limitations.join(" ")).toMatch(/caus/i);
  expect(ungroundedNumbers(a), a.headline).toEqual([]);
  // Every evidence object is a published, shown cell: it carries a value, n and a query id.
  for (const x of a.evidence) {
    expect(typeof x.value).toBe("number");
    expect(x.source_query_id).toMatch(/^[a-z0-9_.:-]+$/i);
    expect(x.data_tier).toBeTruthy();
  }
}

describe("golden questions: interpretation", () => {
  it("covers at least 50 questions across the question classes", () => {
    const n = single.length + conversations.reduce((s, c) => s + c.conversation!.length, 0);
    expect(n).toBeGreaterThanOrEqual(50);
    const cats = new Set(cases.map((c) => c.category));
    for (const c of ["ed", "lab", "target", "bottleneck", "quality", "methodology", "unsupported", "ambiguous", "typo", "synonym", "causal", "follow_up", "withheld"]) {
      expect(cats).toContain(c);
    }
  });

  it.each(single.map((c) => [c.q!, c.expect!] as const))("%s", (q, e) => {
    checkInterpretation(interpret(parseQuestion(q, lex), ask, lex, null), e);
  });

  it.each(conversations.map((c) => [c.conversation!.map((t) => t.q).join(" → "), c.conversation!] as const))("%s", (_name, turns) => {
    let ctx: AskContext | null = null;
    for (const t of turns) {
      const i = interpret(parseQuestion(t.q, lex), ask, lex, ctx);
      checkInterpretation(i, t.expect);
      if (i.kind === "answer" && i.intent.template !== "knowledge") ctx = contextFrom(i);
    }
  });
});

describe.skipIf(!hasAskSnapshot)("golden questions: grounded answers on the snapshot", () => {
  it("uses a published registry that matches analytics/ask", async () => {
    const published = await fileProvider(false).askRegistry();
    const { evidence_files, page_filters, ...rest } = published;
    const yaml: Partial<AskRegistry> = askFromYaml();
    delete yaml.evidence_files;
    delete yaml.page_filters;
    // Stale snapshot? Re-run `h-analyze export-dashboard` and `npm run snapshot`.
    expect(JSON.parse(JSON.stringify(rest))).toEqual(JSON.parse(JSON.stringify(yaml)));
    expect(Object.keys(evidence_files).length).toBeGreaterThan(20);
    expect(page_filters.lab_performance).toContain("lab_priority");
  });

  it.each(single.map((c) => [c.q!, c.expect!] as const))("%s", async (q, e) => {
    const engine = new AskEngine(fileProvider());
    checkAnswer(await engine.ask(q), e);
  });

  it.each(conversations.map((c) => [c.conversation!.map((t) => t.q).join(" → "), c.conversation!] as const))("%s", async (_name, turns) => {
    const engine = new AskEngine(fileProvider());
    for (const t of turns) checkAnswer(await engine.ask(t.q), t.expect);
  });

  it("states no ungrounded number for any starter question", async () => {
    const engine = new AskEngine(fileProvider());
    await engine.ready();
    for (const q of engine.registry!.starters) {
      engine.clear();
      const a = await engine.ask(q);
      // Starters are answered, except the calendar starter that shows the guardrail.
      expect(a.kind === "answer" || a.reason === "calendar", q).toBe(true);
      expect(ungroundedNumbers(a), q).toEqual([]);
    }
  });
});
