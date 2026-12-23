// Ask H-Analyze (public analytics): interpretation intents answered by the deterministic
// interpretation engine from the published, disclosure-controlled page results — the same
// objects the dashboard draws. "This chart" is the chart of the previous answer.
import type { DashboardDataProvider } from "../data/provider";
import type { Manifest } from "../data/types";
import type { InterpretIntent } from "../interpret/ask";
import { INTERPRET_STEPS, chartAnswerParts, statementEvidence } from "../interpret/ask";
import { publishedContext } from "../interpret/context";
import type { Interpretation } from "../interpret/engine";
import { interpretVisual, statements } from "../interpret/engine";
import type { Answer } from "./compose";
import { answerId } from "./compose";

/** The analysis the public Ask interprets as a whole: the Executive Overview, in page order. */
export const PUBLIC_ANALYSIS = "executive_overview";

export const PUBLIC_INTERPRET_RULE =
  "Public findings are the interpretations of the Executive Overview charts, in page order; a finding with a monitor-only consideration is not counted as one to act on.";

function base(question: string, headline: string, extra: Partial<Answer>): Answer {
  return {
    id: answerId(),
    question,
    kind: "answer",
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
    steps: INTERPRET_STEPS,
    log: [],
    causal: false,
    contextUsed: false,
    corrected: [],
    context: null,
    ...extra,
  };
}

export async function publicInterpretAnswer(
  provider: DashboardDataProvider,
  manifest: Manifest,
  question: string,
  intent: InterpretIntent,
  lastChart: { product: string; visual: string } | null,
): Promise<Answer> {
  const tier = manifest.data_tier.label;
  if (intent === "chart") {
    if (!lastChart) {
      return {
        ...base(question, "Which chart? Ask about a measure first (for example “ED length of stay by acuity”), then ask what the chart means — or use “Interpret this chart” on any chart card.", {}),
        kind: "clarify",
        options: [
          { label: "ED length of stay by acuity", question: "How does ED length of stay differ by acuity?" },
          { label: "Lab turnaround by priority", question: "How does lab turnaround differ by priority?" },
        ],
        log: [{ label: "Intent", value: "Interpretation: chart (no chart in context)" }],
      };
    }
    const page = await provider.page(lastChart.product);
    const v = page.visuals.find((x) => x.key === lastChart.visual);
    const i = v ? interpretVisual(v, publishedContext(page, v)) : null;
    if (!v || !i) {
      return base(question, "The chart of the previous answer is a table or headline figure; its values are stated directly and have no separate interpretation.", {
        classLabel: "Interpretation",
        intentKey: "interpret_chart",
        dashboard: { product: lastChart.product, visual: lastChart.visual, filter: null },
        log: [{ label: "Intent", value: "Interpretation: chart" }],
      });
    }
    return base(question, "", {
      ...chartAnswerParts(i),
      evidence: statementEvidence(statements(i), tier, [v.result!, ...page.visuals.filter((k) => k.visual === "kpi" && k.result).map((k) => k.result!)]),
      dashboard: { product: lastChart.product, visual: lastChart.visual, filter: null },
      contextUsed: true,
      log: [
        { label: "Intent", value: "Interpretation: chart" },
        { label: "Chart", value: v.title },
      ],
    });
  }

  const page = await provider.page(PUBLIC_ANALYSIS);
  const all = page.visuals
    .map((v) => ({ v, i: interpretVisual(v, publishedContext(page, v)) }))
    .filter((x): x is { v: (typeof page.visuals)[0]; i: Interpretation } => x.i !== null);
  const act = all.filter((x) => x.i.decision_category !== "monitor");
  const results = page.visuals.flatMap((v) => (v.result ? [v.result] : []));
  let chosen = all.slice(0, 5);
  let headline: string;
  let points: string[];
  if (intent === "important") {
    chosen = (act.length ? act : all).slice(0, 1);
    headline = chosen[0]?.i.finding.text ?? "No chart on the Executive Overview has an interpretation.";
    points = chosen[0]?.i.decision_consideration ? [`Consideration: ${chosen[0].i.decision_consideration.text}`] : [];
  } else if (intent === "attention") {
    chosen = act.slice(0, 5);
    headline = `${chosen.length} Executive Overview chart${chosen.length === 1 ? "" : "s"} call${chosen.length === 1 ? "s" : ""} for a closer look:`;
    points = chosen.map((x) => `${x.v.title}: ${x.i.finding.text}`);
  } else if (intent === "leadership") {
    chosen = act.slice(0, 5);
    headline = "Decision considerations from the Executive Overview, for the public MIMIC-IV demo sample:";
    points = [...new Set(chosen.map((x) => x.i.decision_consideration?.text).filter((t): t is string => !!t))];
  } else {
    headline = `Interpretation of the Executive Overview (public MIMIC-IV demo sample): ${chosen.length} charts.`;
    points = chosen.map((x) => `${x.v.title}: ${x.i.finding.text}`);
  }
  const first = chosen[0];
  return base(question, headline, {
    classLabel: "Interpretation",
    intentKey: `interpret_${intent}`,
    points,
    interpretation: PUBLIC_INTERPRET_RULE,
    limitations: ["Describes the public MIMIC-IV demo sample, not hospital-wide performance.", "Differences between groups are associations, not evidence of cause.", "Targets are illustrative, not clinical standards."],
    evidence: statementEvidence(
      chosen.flatMap((x) => statements(x.i)),
      tier,
      [...results, ...page.visuals.flatMap((v) => (v.series ?? []).map((s) => s.result))],
    ),
    dashboard: first ? { product: PUBLIC_ANALYSIS, visual: first.v.key, filter: null } : null,
    log: [{ label: "Intent", value: `Interpretation: ${intent}` }],
  });
}
