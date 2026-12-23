// Ask H-Analyze session engine: loads the published intent registry once, then answers each
// question from ONLY the evidence files its intent needs. The conversation context lives in
// memory; nothing is stored in the browser, and clear() or a page refresh forgets it.
import type { DashboardDataProvider } from "../data/provider";
import type { Answer, ComposeData } from "./compose";
import { bundleKey, compose, hydrateBundle, knowledgeRefs } from "./compose";
import type { CompiledLexicon } from "./normalize";
import { compileLexicon } from "./normalize";
import { parseQuestion } from "./parse";
import type { AskContext, Interpretation } from "./resolve";
import { interpret } from "./resolve";
import type { AskRegistry, EvidenceBundle, Intent, VisualRef } from "./types";
import { interpretIntent } from "../interpret/ask";
import { normalize } from "./normalize";
import { publicInterpretAnswer } from "./interpretPublic";

export const MAX_QUESTION_LENGTH = 300;

/** Evidence files an interpretation needs (none for declines other than calendar, or clarifications). */
export function neededRefs(interp: Interpretation, ask: AskRegistry): VisualRef[] {
  let intent: Intent | undefined;
  if (interp.kind === "answer") intent = interp.intent;
  else if (interp.kind === "decline" && interp.reason === "calendar") intent = ask.intents.find((i) => i.key === ask.responses.calendar);
  if (!intent) return [];
  const refs: VisualRef[] = intent.template === "knowledge" ? knowledgeRefs(intent) : [intent.source!, ...(intent.also ?? [])];
  const seen = new Set<string>();
  return refs.filter((r) => {
    const k = bundleKey(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export class AskEngine {
  private data: ComposeData | null = null;
  private lex: CompiledLexicon | null = null;
  private loading: Promise<void> | null = null;
  private context: AskContext | null = null;
  /** The chart of the last answer that pointed to one ("What does this chart mean?"). */
  private lastChart: { product: string; visual: string } | null = null;

  constructor(private readonly provider: DashboardDataProvider) {}

  /** Load the registry, metric registry and manifest (small files; evidence loads per question). */
  ready(): Promise<void> {
    if (!this.loading) {
      this.loading = Promise.all([this.provider.askRegistry(), this.provider.registry(), this.provider.manifest()]).then(
        ([ask, registry, manifest]) => {
          this.data = { ask, registry, manifest, bundles: new Map() };
          this.lex = compileLexicon(ask.lexicon);
        },
      );
      this.loading.catch(() => (this.loading = null));
    }
    return this.loading;
  }

  get registry(): AskRegistry | null {
    return this.data?.ask ?? null;
  }

  get hasContext(): boolean {
    return this.context !== null;
  }

  private async load(refs: VisualRef[]): Promise<void> {
    const data = this.data!;
    await Promise.all(
      refs.map(async (ref) => {
        const key = bundleKey(ref);
        if (data.bundles.has(key)) return;
        const path = data.ask.evidence_files[key];
        if (!path) throw new Error(`No evidence file is published for ${key}`);
        const bundle: EvidenceBundle = hydrateBundle(await this.provider.evidence(path), data.registry);
        data.bundles.set(key, bundle);
      }),
    );
  }

  /** Interpret a question without loading evidence (used by tests and the interpretation log). */
  interpret(question: string): Interpretation {
    if (!this.data || !this.lex) throw new Error("AskEngine.ready() has not completed");
    const parsed = parseQuestion(question.slice(0, MAX_QUESTION_LENGTH), this.lex);
    return interpret(parsed, this.data.ask, this.lex, this.context);
  }

  async ask(question: string): Promise<Answer> {
    await this.ready();
    const text = question.trim().slice(0, MAX_QUESTION_LENGTH);
    // Interpretation intents use the deterministic interpretation engine (ADR-012).
    const ii = interpretIntent(normalize(text));
    if (ii) {
      const a = await publicInterpretAnswer(this.provider, this.data!.manifest, text, ii, this.lastChart);
      if (a.dashboard) this.lastChart = { product: a.dashboard.product, visual: a.dashboard.visual };
      return a;
    }
    const interp = this.interpret(text);
    await this.load(neededRefs(interp, this.data!.ask));
    const answer = compose(text, interp, this.data!);
    // Analytical answers set the context; declines, clarifications and methodology answers keep
    // the previous one so "what about P90?" still refers to the last analytical question.
    if (answer.context) this.context = answer.context;
    const chart = answer.dashboard ?? answer.chart;
    if (chart) this.lastChart = { product: chart.product, visual: chart.visual };
    return answer;
  }

  /** Forget the conversation context (the "Clear conversation" control). */
  clear(): void {
    this.context = null;
    this.lastChart = null;
  }
}
