// Healthcare Data Workspace (ADR-011): the user's own laboratory or ED workflow file, analysed
// locally in this browser with DuckDB-Wasm. Loaded on demand; nothing is uploaded or stored.
import { useEffect, useSyncExternalStore } from "react";
import type { Registry } from "../data/types";
import type { Go } from "../lib/route";
import { ASK_PAGE, WORKSPACE_PAGE } from "../lib/route";
import { askBridge } from "../workspace/bridge";
import type { Step } from "../workspace/store";
import { workspace } from "../workspace/store";
import AnalysisStep from "../workspace/ui/AnalysisStep";
import DataStep from "../workspace/ui/DataStep";
import MappingStep from "../workspace/ui/MappingStep";
import QualityStep from "../workspace/ui/QualityStep";

const STEPS: { key: Step; label: string }[] = [
  { key: "data", label: "Data" },
  { key: "mapping", label: "Mapping" },
  { key: "quality", label: "Quality" },
  { key: "analysis", label: "Analysis" },
];

export default function Workspace({ registry, onGo }: { registry: Registry; onGo: Go }) {
  const s = useSyncExternalStore(workspace.subscribe, workspace.getSnapshot);
  workspace.baseRegistry = registry;

  useEffect(() => {
    document.title = `${WORKSPACE_PAGE.heading} · H-Analyze by ProbeSyQ`;
  }, []);

  const reachable: Record<Step, boolean> = { data: true, mapping: !!s.mapping, quality: !!s.model, analysis: s.analysisBuilt };
  const current = STEPS.findIndex((x) => x.key === s.step);

  return (
    <div className="page ws-page" data-testid="page-workspace">
      <header className="page-head">
        <h1 className="page-title" tabIndex={-1}>
          {WORKSPACE_PAGE.heading}
        </h1>
        {/* The full privacy statement belongs to the Data step; later steps carry the header's "My Data · Local" badge. */}
        {s.step === "data" && <p className="page-question">{WORKSPACE_PAGE.question}</p>}
      </header>

      <div className="ws-bar">
        <nav aria-label="Workspace steps">
          <ol className="ws-steps" data-testid="ws-steps">
            {STEPS.map((st, i) => (
              <li key={st.key}>
                <button
                  type="button"
                  aria-current={s.step === st.key ? "step" : undefined}
                  className={i < current ? "is-done" : undefined}
                  disabled={!reachable[st.key] || !!s.busy}
                  onClick={() => workspace.goto(st.key)}
                >
                  <span className="ws-step-n">{i + 1}</span> {st.label}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        {(s.file || s.choice) && (
          <button type="button" className="btn-reset ws-clear" onClick={() => void workspace.clear()} data-testid="ws-clear">
            Clear workspace
          </button>
        )}
      </div>

      <p className="ws-busy" role="status" aria-live="polite" data-testid="ws-busy">
        {s.busy ? (
          <>
            <span className="ws-spinner" aria-hidden="true" />
            {s.busy}…
          </>
        ) : null}
      </p>
      {s.error && (
        <p role="alert" className="notice ws-error" data-testid="ws-error">
          {s.error}
        </p>
      )}

      {s.step === "data" && <DataStep s={s} />}
      {s.step === "mapping" && s.mapping && s.profile && <MappingStep s={s} />}
      {s.step === "quality" && s.model && <QualityStep s={s} />}
      {s.step === "analysis" && s.model && (
        <AnalysisStep
          s={s}
          baseRegistry={registry}
          onAsk={() => {
            askBridge.setContext("workspace");
            onGo(ASK_PAGE.slug);
          }}
        />
      )}
    </div>
  );
}
