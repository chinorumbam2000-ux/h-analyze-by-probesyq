// The Ask H-Analyze conversation: memory only. It lives in this module (loaded with the Ask
// page), so it survives moving between dashboard pages and is gone after a refresh. Nothing
// is written to localStorage, cookies or any server.
import type { DashboardDataProvider } from "../data/provider";
import type { Answer } from "./compose";
import { AskEngine } from "./engine";

export interface Turn {
  id: number;
  question: string;
  answer: Answer | null;
  error: string | null;
}

export interface SessionState {
  turns: Turn[];
  pending: boolean;
  /** Turn whose evidence the side panel shows (the latest answer by default). */
  selected: number | null;
  /** Polite live-region text for screen readers. */
  announcement: string;
}

export const LOAD_ERROR = "The published results for this answer could not be loaded, so no numbers are shown.";

/** What a conversation needs from an answering engine (published results or the local workspace). */
export interface ConversationEngine {
  ask(question: string): Promise<Answer>;
  clear(): void;
}

export class AskSession<E extends ConversationEngine = AskEngine> {
  readonly engine: E;
  private state: SessionState = { turns: [], pending: false, selected: null, announcement: "" };
  private listeners = new Set<() => void>();
  private nextId = 1;
  private generation = 0;

  constructor(engine: E) {
    this.engine = engine;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  private patchTurn(id: number, patch: Partial<Turn>) {
    this.set({ turns: this.state.turns.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  }

  async ask(question: string): Promise<void> {
    const q = question.trim();
    if (!q || this.state.pending) return;
    const id = this.nextId++;
    const generation = this.generation;
    this.set({
      turns: [...this.state.turns, { id, question: q, answer: null, error: null }],
      pending: true,
      announcement: "Looking up the governed results…",
    });
    try {
      const answer = await this.engine.ask(q);
      if (generation !== this.generation) {
        // Cleared while answering: forget the context this answer just set.
        this.engine.clear();
        return;
      }
      this.patchTurn(id, { answer });
      this.set({ selected: answer.kind === "answer" ? id : this.state.selected, announcement: `Answer: ${answer.headline}` });
    } catch {
      if (generation === this.generation) {
        this.patchTurn(id, { error: LOAD_ERROR });
        this.set({ announcement: LOAD_ERROR });
      }
    } finally {
      this.set({ pending: false });
    }
  }

  select(id: number) {
    this.set({ selected: id });
  }

  clear() {
    this.generation++;
    this.engine.clear();
    this.set({ turns: [], selected: null, pending: false, announcement: "Conversation cleared." });
  }
}

const sessions = new WeakMap<DashboardDataProvider, AskSession>();

export function sessionFor(provider: DashboardDataProvider): AskSession {
  let s = sessions.get(provider);
  if (!s) {
    s = new AskSession(new AskEngine(provider));
    sessions.set(provider, s);
  }
  return s;
}
