// Ask H-Analyze interpretation intents (ADR-012, Parts 40–41). Both Ask contexts route these
// questions to the deterministic interpretation engine and Executive Summary, so an answer can
// never say something the "Interpret this chart" panel or the summary would not:
//   interpret   "Interpret this analysis", "Summarize this analysis"
//   chart       "What does this chart mean?"
//   attention   "What should I pay attention to?"
//   important   "What is the most important finding?"
//   leadership  "What should leadership investigate?"
// ("What is the main bottleneck?" stays with the bottleneck intent, which uses the same rules.)
import type { Answer } from "../ask/compose";
import type { EvidenceObject } from "../ask/types";
import type { Result, Row } from "../data/types";
import type { Interpretation, Statement } from "./engine";
import { statements } from "./engine";

export type InterpretIntent = "interpret" | "chart" | "attention" | "important" | "leadership";

const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const any = (q: string, phrases: string[]) => phrases.some((p) => new RegExp(`(^| )${esc(p)}( |$)`).test(q));

const CHART = ["what does this chart mean", "what does the chart mean", "what does this chart show", "explain this chart", "interpret this chart", "what does this graph mean", "what does this visual mean"];
const IMPORTANT = ["most important finding", "most important result", "key finding", "main finding", "main takeaway", "key takeaway", "top finding", "biggest finding", "headline finding", "most important thing"];
const LEADERSHIP = ["leadership", "leaders", "board", "senior management", "executives", "what should we investigate", "what should be investigated", "what to investigate", "next steps"];
const ATTENTION = ["pay attention", "attention to", "focus on", "watch out for", "look at first", "stands out", "stand out", "what matters most"];
const INTERPRET = ["interpret this analysis", "interpret the analysis", "interpret my analysis", "interpret my data", "interpret this", "summarize this analysis", "summarise this analysis", "summarize the analysis", "summarise the analysis", "summarize my analysis", "summarise my analysis", "executive summary", "what does this analysis show", "what does this analysis mean", "what does this mean", "give me a summary", "summary of this analysis"];

/** The interpretation intent of a normalized question, if any. */
export function interpretIntent(q: string): InterpretIntent | null {
  if (any(q, CHART)) return "chart";
  if (any(q, IMPORTANT)) return "important";
  if (any(q, LEADERSHIP)) return "leadership";
  if (any(q, ATTENTION)) return "attention";
  if (any(q, INTERPRET)) return "interpret";
  return null;
}

export const INTERPRET_STEPS = [
  "Matched the question to the interpretation intent (no SQL was generated from the question).",
  "Selected statements with the same fixed, documented rules as the Executive Summary and the “Interpret this chart” panel.",
  "Every number comes from the displayed results; no AI language model was used and nothing was sent over the network.",
];

/** Evidence objects for the cell numbers of a set of statements (one per distinct cell). */
function rowFor(r: Result | undefined, group: string | null): Row | undefined {
  if (!r) return undefined;
  if (group === null) return r.totals ?? (r.dimensions.length ? undefined : r.rows[0]);
  return r.rows.find((row) => r.dimensions.map((d) => String(row.dimensions[d.key]?.value)).join("|") === group);
}

export function statementEvidence(sts: Statement[], tier: string, results: Result[]): EvidenceObject[] {
  const seen = new Set<string>();
  const out: EvidenceObject[] = [];
  for (const st of sts) {
    for (const n of st.numbers) {
      const src = n.source;
      if (src.kind !== "cell") continue;
      const key = `${src.query_id}|${src.metric}|${src.group}`;
      if (seen.has(key) || src.query_id === "contract") continue;
      seen.add(key);
      const r = results.find((x) => x.query_id === src.query_id);
      const row = rowFor(r, src.group);
      const cell = row?.values[src.metric.split(".")[0]];
      const labels: Record<string, string> = {};
      const values: Record<string, string | number | null> = {};
      for (const [k, v] of Object.entries(row?.dimensions ?? {})) {
        labels[k] = v.label;
        values[k] = v.value;
      }
      out.push({
        finding: st.text,
        metric: src.metric,
        value: n.value,
        display: n.display,
        unit: n.unit,
        comparison: null,
        dimensions: labels,
        dimension_values: values,
        filters: r?.request.filters ?? {},
        sample_size: cell?.n ?? 0,
        stability: "ok",
        scope: src.group ? "row" : "total",
        quality_context: null,
        limitations: (r?.limitations ?? []).map((l) => l.text),
        data_tier: tier,
        source_query_id: src.query_id,
      });
    }
  }
  return out;
}

/** The parts of an Answer for one chart's interpretation. */
export function chartAnswerParts(i: Interpretation): Pick<Answer, "headline" | "points" | "limitations" | "interpretation" | "classLabel" | "intentKey"> {
  return {
    headline: i.finding.text,
    points: [i.operational_meaning, i.decision_consideration].filter((s): s is Statement => !!s).map((s) => s.text).concat(i.data_reliability ? [`Data reliability: ${i.data_reliability.summary}`] : []),
    limitations: i.limitations,
    interpretation: "Produced by the same fixed rules as the chart's “Interpret this chart” panel.",
    classLabel: "Interpretation",
    intentKey: "interpret_chart",
  };
}

export { statements };
