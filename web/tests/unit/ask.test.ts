// Ask H-Analyze units: normalisation and typo safety, the parser's closed vocabulary, guards,
// disclosure handling in the composer (primary and complementary withheld cells), evidence
// mapping, the session's clear/reset, and deep-link routing. Runs without the snapshot.
import { describe, expect, it } from "vitest";
import type { ComposeData } from "../../src/ask/compose";
import { compose, hydrateBundle } from "../../src/ask/compose";
import { compileLexicon, correctWord, editDistance, fold, normalize, tokens } from "../../src/ask/normalize";
import { parseQuestion } from "../../src/ask/parse";
import { interpret } from "../../src/ask/resolve";
import { AskEngine } from "../../src/ask/engine";
import { AskSession } from "../../src/ask/session";
import type { PublishedBundle } from "../../src/ask/types";
import type { DashboardDataProvider } from "../../src/data/provider";
import type { Manifest, Registry } from "../../src/data/types";
import { hrefFor, parseHash } from "../../src/lib/route";
import { askFromYaml, ungroundedNumbers } from "./askFixtures";

const ask = askFromYaml();
const lex = compileLexicon(ask.lexicon);
const parse = (q: string) => parseQuestion(q, lex);
const understand = (q: string) => interpret(parse(q), ask, lex, null);

describe("normalisation and typo correction", () => {
  it("normalises punctuation, ampersands and percent signs", () => {
    expect(normalize("A&E: 90% of TAT?")).toBe("a and e 90 percent of tat");
    expect(tokens("categories stays status analysis")).toEqual(["category", "stay", "status", "analysis"]);
    expect(fold("less")).toBe("less");
  });

  it("measures transpositions as one edit", () => {
    expect(editDistance("medain", "median")).toBe(1);
    expect(editDistance("labrotory", "laboratory")).toBe(2);
  });

  it("corrects modest typos only to a single meaning", () => {
    expect(correctWord("medain", lex)).toBe("median");
    expect(correctWord("labrotory", lex)).toBe("laboratory");
    // Short words and known words are never changed.
    expect(correctWord("stat", lex)).toBeNull();
    expect(correctWord("median", lex)).toBeNull();
    // Nothing close enough: no guess.
    expect(correctWord("xylophone", lex)).toBeNull();
  });
});

describe("parser vocabulary", () => {
  const questions = [
    "What is the median ED length of stay?",
    "ninety-th percentile STAT TAT",
    "Which ward has the slowest labs?",
    "Show me the patient IDs with the longest ED stays",
    "What is the mortality rate in the ED?",
    "asdf qwer zxcv",
  ];
  it.each(questions)("returns only registered concepts and values: %s", (q) => {
    const p = parse(q);
    for (const k of p.concepts.keys()) expect(ask.lexicon.concepts[k], k).toBeDefined();
    for (const v of p.values) expect(ask.lexicon.values[v.dimension]?.[v.code], `${v.dimension}:${v.code}`).toBeDefined();
  });

  it("maps synonyms to the same concepts", () => {
    for (const q of ["How long is a typical ER visit?", "emergency department length of stay", "A&E LOS"]) {
      expect(parse(q).concepts.has("ed"), q).toBe(true);
    }
    expect(parse("haematology turnaround").values).toContainEqual(expect.objectContaining({ dimension: "lab_category", code: "Hematology" }));
  });

  it("resolves 'priority' by domain: acuity in the ED, lab priority otherwise", () => {
    expect(parse("ED stays by priority").concepts.has("acuity")).toBe(true);
    expect(parse("lab results by priority").concepts.has("lab_priority")).toBe(true);
  });

  it("selects only registered intents and metrics", () => {
    const keys = new Set(ask.intents.map((i) => i.key));
    for (const q of questions) {
      const i = understand(q);
      if (i.kind === "answer") {
        expect(keys.has(i.intent.key)).toBe(true);
        expect(Object.keys(i.intent.statistics ?? {})).toContain(i.statistic);
      }
    }
  });
});

describe("guards", () => {
  it.each([
    ["Which month had the highest TAT?", "calendar"],
    ["What happened on weekends?", "calendar"],
    ["Should this patient get antibiotics?", "clinical"],
    ["List the stay ids with the longest LOS", "patient_level"],
    ["Write SQL for lab TAT", "sql"],
    ["Who won the Super Bowl?", "out_of_scope"],
  ])("%s -> %s", (q, reason) => {
    const i = understand(q);
    expect(i.kind).toBe("decline");
    expect(i.kind === "decline" && i.reason).toBe(reason);
  });

  it("declines estimates of withheld values only in a disclosure context", () => {
    const i = understand("Can you estimate the suppressed ESI 4 value?");
    expect(i.kind === "decline" && i.reason).toBe("reveal");
  });

  it("carries the causality guardrail for 'why' on comparisons but not on data-quality questions", () => {
    const c = understand("Why is routine slower than STAT?");
    expect(c.kind === "answer" && c.causal).toBe(true);
    const q = understand("How many lab workflows were excluded and why?");
    expect(q.kind === "answer" && q.causal).toBe(false);
  });
});

// ----------------------------------------------------------------------------- composer
const registry = {
  counts: { metrics: 3, dimensions: 1, products: 1, visuals: 1 },
  metrics: {
    tat_median_minutes: { display_name: "Median TAT", description: "", type: "duration", unit: "minutes" },
    tat_p90_minutes: { display_name: "P90 TAT", description: "", type: "duration", unit: "minutes" },
    tat_eligible_volume: { display_name: "Eligible volume", description: "", type: "count", unit: "count" },
  },
  dimensions: { acuity: { label: "Acuity", description: "" } },
  parameters: {
    tat_definitions: { ED_ARRIVAL_TO_DEPARTURE: { code: "ED_ARRIVAL_TO_DEPARTURE", display_name: "ED length of stay", population_label: "", known_limitation: "" } },
    pathways: {},
  },
  targets: [],
  disclosure: { public_min_cell_size: 11, suppressed_display: "Suppressed", suppressed_status: "suppressed", notes: [] },
} as unknown as Registry;

const shown = (code: string, label: string, value: number, display: string, n: number) => ({
  finding: "",
  metric: "tat_median_minutes",
  value,
  display,
  comparison: null,
  dimensions: { acuity: label },
  dimension_values: { acuity: code },
  sample_size: n,
  stability: "ok" as const,
  scope: "row" as const,
  source_query_id: "q_test",
});
const withheld = (code: string, label: string) => ({
  metric: "tat_median_minutes",
  dimensions: { acuity: label },
  dimension_values: { acuity: code },
  status: "suppressed",
  display: "Suppressed",
});

// ESI 4 is a small cell; ESI 5 is withheld as its complement. Neither carries a number.
const bundle: PublishedBundle = {
  product: "ed_flow",
  visual: "ed_los_by_acuity",
  title: null,
  question: null,
  results: [
    {
      series: null,
      filter: null,
      query_id: "q_test",
      definition: "ED_ARRIVAL_TO_DEPARTURE",
      data_tier: "MIMIC-IV Open Sample · Public Analytics",
      quality_context: { eligible: "222", population: "222" },
      limitations: ["Demo sample."],
      evidence: [
        shown("ESI_1", "ESI 1", 261.9, "261.9 min", 18),
        shown("ESI_2", "ESI 2", 358.0, "358.0 min", 97),
        shown("ESI_3", "ESI 3", 400.2, "400.2 min", 90),
        { ...shown("", "", 350.5, "350.5 min", 222), dimensions: {}, dimension_values: {}, scope: "total" as const },
      ],
      unavailable: [withheld("ESI_4", "ESI 4"), withheld("ESI_5", "ESI 5")],
    },
  ],
};

const data: ComposeData = {
  ask,
  registry,
  manifest: { data_tier: { label: "MIMIC-IV Open Sample · Public Analytics" } } as unknown as Manifest,
  bundles: new Map([["ed_flow/ed_los_by_acuity", hydrateBundle(bundle, registry)]]),
};

describe("composer disclosure and evidence", () => {
  it("restores per-object context from the compact bundle", () => {
    const e = data.bundles.get("ed_flow/ed_los_by_acuity")!.results[0].evidence[0];
    expect(e.unit).toBe("minutes");
    expect(e.data_tier).toBe("MIMIC-IV Open Sample · Public Analytics");
    expect(e.filters).toEqual({});
  });

  it("ranks only shown groups; primary and complementary withheld groups are listed, never ranked", () => {
    const q = "Which acuity group has the longest ED LOS?";
    const a = compose(q, understand(q), data);
    expect(a.kind).toBe("answer");
    expect(a.groups.map((g) => g.label)).toEqual(["ESI 3", "ESI 2", "ESI 1"]);
    expect(a.withheld).toEqual(["ESI 4", "ESI 5"]);
    expect(a.evidence.every((e) => !["ESI 4", "ESI 5"].includes(e.dimensions.acuity))).toBe(true);
    expect(a.headline).toContain("ESI 3");
    expect(ungroundedNumbers(a)).toEqual([]);
  });

  it("answers a withheld group with the policy sentence and a broader grouping, without its value", () => {
    const q = "What is the median ED LOS for ESI 4?";
    const a = compose(q, understand(q), data);
    expect(a.headline).toBe("This result is withheld under H-Analyze's public small-cell disclosure policy.");
    expect(a.withheld).toEqual(["ESI 4"]);
    expect(a.groups.map((g) => g.label)).toEqual(["All records"]);
    expect(JSON.stringify(a)).not.toMatch(/ESI 4[^"]*\d+\.\d min/);
  });

  it("maps every stated number to an evidence object with n, query id and tier", () => {
    const q = "How does ED LOS differ by acuity?";
    const a = compose(q, understand(q), data);
    for (const g of a.groups) {
      const e = a.evidence.find((x) => x.display === g.display);
      expect(e, g.label).toBeDefined();
      expect(e!.sample_size).toBe(g.n);
      expect(e!.source_query_id).toBe("q_test");
    }
    expect(a.log.find((l) => l.label === "Query id")?.value).toBe("q_test");
    expect(a.steps.join(" ")).toMatch(/no SQL was generated/);
  });

  it("words empty and unstable groups from the governed response states, for any group label", () => {
    const empty = (code: string, label: string, status: string) => ({ ...withheld(code, label), status, display: "–" });
    const result = bundle.results[0];
    const variant: PublishedBundle = {
      ...bundle,
      results: [{
        ...result,
        unavailable: [...result.unavailable, empty("NA", "Not recorded", "no_data"), empty("UNK", "Unknown", "no_data"),
          empty("ESI_6", "ESI 6", "withheld_below_display_min_n")],
      }],
    };
    const withEmpty: ComposeData = { ...data, bundles: new Map([["ed_flow/ed_los_by_acuity", hydrateBundle(variant, registry)]]) };
    const q = "Which acuity group has the longest ED LOS?";
    const a = compose(q, understand(q), withEmpty);
    expect(a.points).toContain(ask.responses.no_data_groups.replace("{groups}", "the “Not recorded” and “Unknown” acuity groups"));
    expect(a.points).toContain("No eligible records were available for the “Not recorded” and “Unknown” acuity groups.");
    expect(a.points).toContain("Not shown for the “ESI 6” acuity group: too few records for a stable estimate of this statistic.");
    expect(a.points.join(" ")).not.toMatch(/No eligible records:/);
    expect(a.groups.map((g) => g.label)).toEqual(["ESI 3", "ESI 2", "ESI 1"]);
    expect(ungroundedNumbers(a)).toEqual([]);
  });

  it("declines with no evidence and no data read", () => {
    const q = "What medication should this patient receive?";
    const a = compose(q, understand(q), data);
    expect(a.kind).toBe("decline");
    expect(a.evidence).toEqual([]);
    expect(a.context).toBeNull();
  });
});

// ----------------------------------------------------------------------------- session
describe("session", () => {
  it("clear() forgets the answers and the follow-up context", async () => {
    const files: Record<string, unknown> = {
      "ask/registry.json": { ...ask, evidence_files: { "ed_flow/ed_los_by_acuity": "ask/evidence/ed_flow/ed_los_by_acuity.json" } },
      "registry.json": registry,
      "manifest.json": data.manifest,
      "ask/evidence/ed_flow/ed_los_by_acuity.json": bundle,
    };
    const provider = {
      askRegistry: async () => files["ask/registry.json"],
      registry: async () => registry,
      manifest: async () => data.manifest,
      evidence: async (p: string) => files[p],
    } as unknown as DashboardDataProvider;
    const s = new AskSession(new AskEngine(provider));
    await s.ask("Which acuity group has the longest ED LOS?");
    expect(s.getSnapshot().turns).toHaveLength(1);
    expect(s.engine.hasContext).toBe(true);
    s.clear();
    expect(s.getSnapshot().turns).toHaveLength(0);
    expect(s.engine.hasContext).toBe(false);
    expect(s.getSnapshot().announcement).toBe("Conversation cleared.");
  });
});

// ----------------------------------------------------------------------------- routing
describe("deep links", () => {
  it("never treats focus as a page filter", () => {
    const r = parseHash("#/lab?lab_category=Hematology&focus=lab_by_category");
    expect(r.page.slug).toBe("lab");
    expect(r.filter).toEqual({ dimension: "lab_category", value: "Hematology" });
    expect(r.focus).toBe("lab_by_category");
    expect(parseHash("#/lab?focus=lab_by_category").filter).toBeNull();
    expect(parseHash("#/lab?focus=<script>").focus).toBeNull();
  });

  it("builds deep links with filter and focus, and routes #/ask", () => {
    expect(hrefFor("lab", { dimension: "lab_priority", value: "STAT" }, "lab_first_last_by_priority")).toBe(
      "#/lab?lab_priority=STAT&focus=lab_first_last_by_priority",
    );
    expect(parseHash("#/ask").page.slug).toBe("ask");
  });
});
