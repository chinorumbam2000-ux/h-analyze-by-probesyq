// Ask H-Analyze: natural-language questions over the governed, published results (ADR-010).
// Deterministic: a registered intent per question, evidence for every number, no SQL, no model.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Answer } from "../ask/compose";
import { pageLabel } from "../ask/compose";
import { MAX_QUESTION_LENGTH } from "../ask/engine";
import type { Turn } from "../ask/session";
import { sessionFor } from "../ask/session";
import { AnswerVisual, EvidencePanel, FigureList } from "../components/AskParts";
import { useLoad, useProvider } from "../data/context";
import type { Manifest, Registry } from "../data/types";
import type { Go } from "../lib/route";
import { ASK_PAGE, WORKSPACE_PAGE, hrefFor, pageForProduct } from "../lib/route";
import { askBridge } from "../workspace/bridge";

/** Side-by-side evidence panel from this width; below it, evidence collapses under each answer. */
const WIDE_QUERY = "(min-width: 1000px)";

function useMedia(query: string): boolean {
  const get = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query).matches : true);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return matches;
}

/** Starter questions shown before the first answer; the rest are one click away under "More questions to try". */
const FIRST_STARTERS = 6;

const WORKSPACE_BADGE = "Analysis: My uploaded data";
const WORKSPACE_FOOT =
  "No SQL was written from your question and no external AI model was used: answers come from approved workspace metrics computed locally in this browser on your uploaded data.";

function Starters({ starters, onAsk, compact, disabled }: { starters: string[]; onAsk: (q: string) => void; compact?: boolean; disabled: boolean }) {
  const chips = (qs: string[]) => (
    <ul>
      {qs.map((q) => (
        <li key={q}>
          <button type="button" className="ask-chip-btn" onClick={() => onAsk(q)} disabled={disabled}>
            {q}
          </button>
        </li>
      ))}
    </ul>
  );
  if (compact) {
    return (
      <section className="ask-starters is-compact" aria-labelledby="ask-more-h" data-testid="ask-starters">
        <h2 id="ask-more-h" className="ask-starters-title">
          More questions to try
        </h2>
        {chips(starters)}
      </section>
    );
  }
  const rest = starters.slice(FIRST_STARTERS);
  return (
    <section className="ask-starters" aria-labelledby="ask-start-h" data-testid="ask-starters">
      <h2 id="ask-start-h" className="ask-starters-title">
        Try a question
      </h2>
      {chips(starters.slice(0, FIRST_STARTERS))}
      {rest.length > 0 && (
        <details className="ask-more" data-testid="ask-more-starters">
          <summary>More questions to try ({rest.length})</summary>
          {chips(rest)}
        </details>
      )}
    </section>
  );
}

interface AnswerProps {
  answer: Answer;
  registry: Registry;
  tierLabel: string;
  wide: boolean;
  selected: boolean;
  onSelect: () => void;
  onAsk: (q: string) => void;
  onGo: Go;
  disabled: boolean;
  /** Closing note of the evidence panel (how answers were produced). */
  foot?: string;
}

function AnswerCard({ answer, registry, tierLabel, wide, selected, onSelect, onAsk, onGo, disabled, foot }: AnswerProps) {
  const dash = answer.dashboard;
  const page = dash ? pageForProduct(dash.product) : undefined;
  const eyebrow = answer.kind === "decline" ? "Not available" : answer.kind === "clarify" ? "Clarification needed" : answer.classLabel;
  const hasVisual = answer.visual !== null && answer.groups.filter((g) => g.value !== null).length >= (answer.visual === "bars" ? 2 : 1);
  return (
    <div
      className={`ask-answer kind-${answer.kind} ${selected && wide ? "is-selected" : ""}`}
      data-testid="ask-answer"
      data-kind={answer.kind}
      data-intent={answer.intentKey ?? ""}
    >
      <div className="ask-answer-head">
        <p className="eyebrow">{eyebrow}</p>
        {answer.contextUsed && <span className="ask-tag">Follow-up · used the previous question</span>}
      </div>
      <p className="ask-headline" data-testid="ask-headline">
        {answer.headline}
      </p>
      {hasVisual ? <AnswerVisual answer={answer} tokens={registry.design_tokens} /> : <FigureList groups={answer.groups} />}
      {answer.withheld.length > 0 && (
        <p className="ask-withheld" data-testid="ask-withheld">
          <span className="font-semibold">Withheld</span> under the public small-cell disclosure policy, and not ranked: {answer.withheld.join(", ")}.
        </p>
      )}
      {answer.points.length > 0 && (
        <ul className="ask-points">
          {answer.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {answer.interpretation && (
        <p className="ask-interp">
          <span className="font-semibold">Interpretation. </span>
          {answer.interpretation}
        </p>
      )}
      {answer.limitations.length > 0 && (
        <div className="ask-limits" data-testid="ask-limitations">
          <p className="font-semibold">{answer.limitations.length > 1 ? "Limitations" : "Limitation"}</p>
          <ul>
            {answer.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      {answer.options.length > 0 && (
        <div className="ask-options" role="group" aria-label={answer.kind === "clarify" ? "Choose what you meant" : "Questions you can ask instead"}>
          {answer.options.map((o) => (
            <button key={o.question} type="button" className="ask-chip-btn" onClick={() => onAsk(o.question)} disabled={disabled}>
              {o.label}
            </button>
          ))}
        </div>
      )}
      {(page || (wide && answer.kind === "answer")) && (
        <div className="ask-actions">
          {page && dash && (
            <a
              href={hrefFor(page.slug, dash.filter, dash.visual)}
              className="ask-link"
              data-testid="ask-deeplink"
              onClick={(e) => {
                e.preventDefault();
                onGo(page.slug, dash.filter, dash.visual);
              }}
            >
              View this in {pageLabel(dash.product)} →
            </a>
          )}
          {wide && answer.kind === "answer" && (
            <button type="button" className="btn-link" aria-pressed={selected} onClick={onSelect}>
              {selected ? "Evidence shown" : "Show evidence"} ({answer.evidence.length + answer.metadata.length})
            </button>
          )}
        </div>
      )}
      {!wide && answer.kind === "answer" && (
        <details className="ask-evidence-inline" data-testid="evidence-inline">
          <summary>
            Evidence ({answer.evidence.length + answer.metadata.length}) and how this was answered
          </summary>
          <EvidencePanel answer={answer} registry={registry} tierLabel={tierLabel} level={3} foot={foot} />
        </details>
      )}
    </div>
  );
}

function TurnView({ turn, ...rest }: { turn: Turn } & Omit<AnswerProps, "answer">) {
  const a = turn.answer;
  return (
    <article className="ask-turn" data-testid="ask-turn" aria-label={`Question: ${turn.question}`}>
      <p className="ask-q">
        <span className="sr-only">You asked: </span>
        {turn.question}
      </p>
      {a && a.corrected.length > 0 && (
        <p className="ask-note" data-testid="ask-corrected">
          Read as: {a.corrected.map((c) => `“${c.from}” → “${c.to}”`).join(", ")}
        </p>
      )}
      {a ? (
        <AnswerCard answer={a} {...rest} />
      ) : turn.error ? (
        <p role="alert" className="ask-answer kind-error">
          {turn.error}
        </p>
      ) : (
        <p className="ask-answer loading">Looking up the governed results…</p>
      )}
    </article>
  );
}

export default function Ask({ manifest, registry, onGo }: { manifest: Manifest; registry: Registry; onGo: Go }) {
  const provider = useProvider();
  const bridge = useSyncExternalStore(askBridge.subscribe, askBridge.getSnapshot);
  // "My data": the workspace conversation, answered locally from the workspace metric registry.
  const link = bridge.context === "workspace" ? bridge.link : null;
  const publicSession = sessionFor(provider);
  const session = link ? link.session : publicSession;
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const boot = useLoad(() => publicSession.engine.ready().then(() => publicSession.engine.registry!), "ask-registry");
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLOListElement>(null);
  const wide = useMedia(WIDE_QUERY);
  const tier = link ? WORKSPACE_BADGE : manifest.data_tier.label;

  useEffect(() => {
    document.title = `${ASK_PAGE.nav} · H-Analyze by ProbeSyQ`;
  }, []);

  // Bring the newest answer into view (the input keeps focus for the next question).
  const last = state.turns[state.turns.length - 1];
  useEffect(() => {
    const el = log.current?.lastElementChild as HTMLElement | null;
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
  }, [last?.id, last?.answer]);

  const ask = (q: string) => {
    if (!q.trim() || state.pending) return;
    setText("");
    void session.ask(q);
    input.current?.focus();
  };

  const selectedTurn = state.turns.find((t) => t.id === state.selected) ?? [...state.turns].reverse().find((t) => t.answer?.kind === "answer");
  const selected = selectedTurn?.answer ?? null;

  if (boot.status === "error") {
    return (
      <div role="alert" className="card card-wide">
        <h1 className="page-title">{ASK_PAGE.heading}</h1>
        <p>The Ask H-Analyze registry could not be loaded ({boot.error.message}). No answers are given rather than unverified ones.</p>
      </div>
    );
  }
  const publicReg = boot.status === "ready" ? boot.data : null;
  const reg = link ? { starters: link.session.engine.starters(), intents: null } : publicReg ? { starters: publicReg.starters, intents: publicReg.intents.length } : null;
  const evRegistry = link ? link.registry : registry;
  const foot = link ? WORKSPACE_FOOT : undefined;
  const shared = {
    registry: evRegistry,
    tierLabel: tier,
    foot,
    wide,
    onAsk: ask,
    onGo,
    disabled: state.pending,
  };

  return (
    <div className="page ask-page" data-testid="page-ask">
      <header className="page-head">
        <h1 className="page-title" tabIndex={-1}>
          {ASK_PAGE.heading}
        </h1>
        <p className="page-question">
          {link
            ? `Ask questions about your analysis (${link.workflowLabel}). Every numerical answer is computed locally from approved workspace metrics.`
            : ASK_PAGE.question}
        </p>
        {link ? (
          <ul className="ask-value" aria-label="How Ask H-Analyze answers" data-testid="ask-trust">
            <li title="Answers use the metrics defined for your confirmed mapping.">Approved workspace metrics</li>
            <li title="Metric, sample size, filters, data quality and limitations.">Evidence for every number</li>
            <li title="Your file stays in this browser; no external AI model is used.">Processed locally</li>
          </ul>
        ) : (
          <ul className="ask-value" aria-label="How Ask H-Analyze answers" data-testid="ask-trust">
            <li title="Answers read the same registry-defined, tested results as the dashboard.">Governed metrics</li>
            <li title="Metric, sample size, data quality, source query and data tier.">Evidence for every number</li>
            <li title="Withheld cells stay withheld: never shown, ranked or approximated.">Disclosure-safe</li>
          </ul>
        )}
      </header>

      <div className="ask-context" data-testid="ask-context">
        {bridge.link ? (
          <div className="seg" role="group" aria-label="Analysis context">
            <span className="seg-label">Analysis</span>
            <button type="button" aria-pressed={!link} onClick={() => askBridge.setContext("public")}>
              Public analytics
            </button>
            <button type="button" aria-pressed={!!link} onClick={() => askBridge.setContext("workspace")}>
              My data
            </button>
          </div>
        ) : (
          <p className="hint">
            To ask about your own laboratory or ED data, build an analysis in{" "}
            <a
              href={hrefFor(WORKSPACE_PAGE.slug)}
              onClick={(e) => {
                e.preventDefault();
                onGo(WORKSPACE_PAGE.slug);
              }}
            >
              {WORKSPACE_PAGE.nav}
            </a>
            .
          </p>
        )}
      </div>

      <div className={`ask-layout ${wide ? "is-wide" : ""}`}>
        <section className="ask-main card" aria-labelledby="ask-conv-h">
          <div className="ask-bar">
            <h2 id="ask-conv-h" className="ask-bar-title">
              Conversation
            </h2>
            <span className="tier-badge" data-testid="ask-tier" title={link ? link.sourceLabel : manifest.data_tier.scope_note}>
              {tier}
            </span>
            <span className="ask-session-note">Session only · cleared on refresh</span>
            <button
              type="button"
              className="btn-reset ask-clear"
              onClick={() => {
                session.clear();
                setText("");
                input.current?.focus();
              }}
              disabled={state.turns.length === 0}
            >
              Clear conversation
            </button>
          </div>

          {state.turns.length === 0 && reg && <Starters starters={reg.starters} onAsk={ask} disabled={state.pending} />}
          {state.turns.length === 0 && !reg && <p className="loading">Loading Ask H-Analyze…</p>}

          {state.turns.length > 0 && (
            <ol className="ask-log" ref={log} aria-label="Questions and answers">
              {state.turns.map((t) => (
                <li key={t.id}>
                  <TurnView
                    turn={t}
                    {...shared}
                    selected={selectedTurn?.id === t.id}
                    onSelect={() => session.select(t.id)}
                  />
                </li>
              ))}
            </ol>
          )}

          <div role="status" aria-live="polite" className="sr-only" data-testid="ask-status">
            {state.announcement}
          </div>

          <form
            className="ask-form"
            onSubmit={(e) => {
              e.preventDefault();
              ask(text);
            }}
          >
            <label htmlFor="ask-input" className="ask-label">
              {link ? "Ask a question about your analysis" : "Ask a question about the governed metrics"}
            </label>
            <div className="ask-input-row">
              <input
                id="ask-input"
                ref={input}
                type="text"
                value={text}
                maxLength={MAX_QUESTION_LENGTH}
                autoComplete="off"
                spellCheck
                placeholder={link ? `e.g. ${reg?.starters[0] ?? "What is the median turnaround time?"}` : "e.g. Which lab priority has longer turnaround time?"}
                aria-describedby="ask-hint"
                onChange={(e) => setText(e.target.value)}
                disabled={!reg}
              />
              <button type="submit" className="btn-primary" disabled={!reg || state.pending || !text.trim()}>
                {state.pending ? "Answering…" : "Ask"}
              </button>
            </div>
            {link ? (
              <p id="ask-hint" className="hint">
                Each question maps to a registered workspace intent over approved metrics, never to free SQL, and is answered in this browser without an external AI model.
                Follow-ups such as “What about P90?” use the previous question. Clinical, causal and record-level questions are declined.
              </p>
            ) : (
              <p id="ask-hint" className="hint">
                Each question maps to {reg?.intents ? `one of ${reg.intents}` : "a"} registered intent{reg?.intents ? "s" : ""}, never to free SQL. Follow-ups such as “What about P90?”
                use the previous question. Calendar, clinical and patient-level questions are declined.
              </p>
            )}
          </form>

          {state.turns.length > 0 && reg && <Starters starters={reg.starters} onAsk={ask} compact disabled={state.pending} />}
        </section>

        {wide && (
          <aside className="ask-aside card" aria-labelledby="evidence-h" data-testid="evidence-aside">
            <EvidencePanel answer={selected} registry={evRegistry} tierLabel={tier} headingId="evidence-h" foot={foot} />
          </aside>
        )}
      </div>
    </div>
  );
}
