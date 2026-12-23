// The link between the Healthcare Data Workspace and Ask H-Analyze. It holds no data and
// imports no engine code, so the Ask page can show the "My data" context without loading the
// workspace (or DuckDB-Wasm) for visitors who never use it. Memory only.
import type { AskSession, ConversationEngine } from "../ask/session";
import type { Registry } from "../data/types";

export interface WorkspaceAskLink {
  session: AskSession<ConversationEngine & { starters(): string[] }>;
  /** Registry-shaped labels of the workspace results (for the evidence panel). */
  registry: Registry;
  workflowLabel: string;
  sourceLabel: string;
}

export interface BridgeState {
  link: WorkspaceAskLink | null;
  context: "public" | "workspace";
}

class AskBridge {
  private state: BridgeState = { link: null, context: "public" };
  private listeners = new Set<() => void>();

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<BridgeState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  connect(link: WorkspaceAskLink) {
    this.state.link?.session.clear();
    this.set({ link, context: "workspace" });
  }

  disconnect() {
    this.state.link?.session.clear();
    this.set({ link: null, context: "public" });
  }

  setContext(context: "public" | "workspace") {
    this.set({ context: context === "workspace" && !this.state.link ? "public" : context });
  }
}

export const askBridge = new AskBridge();
