// Healthcare Data Workspace state: memory only (ADR-011). Nothing here is written to
// localStorage, sessionStorage, IndexedDB, cookies or any server. A refresh starts over;
// clear() terminates the local engine and the spreadsheet worker and forgets the file,
// mapping, results and the "My data" Ask conversation.
import { AskSession } from "../ask/session";
import type { Registry } from "../data/types";
import { askBridge } from "./bridge";
import type { Filter } from "./analytics";
import { WorkspaceAnalytics, workspaceRegistry } from "./analytics";
import { WorkspaceAskEngine } from "./ask";
import type { WorkspaceDashboard } from "./dashboard";
import type { ExecutiveSummary } from "../interpret/summary";
import { executiveSummary } from "../interpret/summary";
import { buildDashboard } from "./dashboard";
import type { SqlEngine } from "./db";
import { EngineUnavailable, LocalDB } from "./db";
import type { FileKind, SheetInfo } from "./ingest";
import { IngestError, ParquetReader, SheetReader, detectKind, loadIntoSource, validateSize } from "./ingest";
import type { MappingState } from "./mapping";
import { blocking, initialMapping, validateMapping } from "./mapping";
import type { WorkspaceModel } from "./model";
import { buildModel } from "./model";
import type { DatasetProfile } from "./profile";
import { profileSource } from "./profile";
import type { ImportOutcome } from "./report";
import { analysisSummary, applyMappingFile, download, mappingFile } from "./report";
import type { WorkflowKey } from "./semantics";
import { WORKFLOWS, roleOf } from "./semantics";
import type { ColumnSuggestion, WorkflowAssessment } from "./suggest";
import { assessWorkflow, suggestMapping } from "./suggest";

export type Step = "data" | "mapping" | "quality" | "analysis";
export type Busy = "Starting the local analytical engine" | "Reading file" | "Profiling" | "Validating" | "Building analytics" | null;

export interface FileInfo {
  name: string;
  kind: FileKind;
  size: number;
  sheets: SheetInfo[] | null;
  sheet: string | null;
  rows: number;
  columns: number;
  synthetic: WorkflowKey | null;
}

export interface WorkspaceState {
  step: Step;
  choice: WorkflowKey | "unsure" | null;
  busy: Busy;
  error: string | null;
  file: FileInfo | null;
  profile: DatasetProfile | null;
  assessment: WorkflowAssessment | null;
  workflow: WorkflowKey | null;
  suggestions: ColumnSuggestion[] | null;
  mapping: MappingState | null;
  mappingNote: string | null;
  /** The model built from the confirmed mapping (quality review), and the mapping it was built from. */
  model: WorkspaceModel | null;
  builtFrom: string | null;
  analysisBuilt: boolean;
  metricKey: string | null;
  filter: Filter | null;
  dashboard: WorkspaceDashboard | null;
  /** Executive Summary of the same measure and filter as the dashboard (ADR-012). */
  summary: ExecutiveSummary | null;
  dashboardBusy: boolean;
  /** The user chose to map fields although no healthcare field name was recognised. */
  manual: boolean;
}

const INITIAL: WorkspaceState = {
  step: "data",
  choice: null,
  busy: null,
  error: null,
  file: null,
  profile: null,
  assessment: null,
  workflow: null,
  suggestions: null,
  mapping: null,
  mappingNote: null,
  model: null,
  builtFrom: null,
  analysisBuilt: false,
  metricKey: null,
  filter: null,
  dashboard: null,
  summary: null,
  dashboardBusy: false,
  manual: false,
};

function message(e: unknown): string {
  if (e instanceof IngestError || e instanceof EngineUnavailable) return e.message;
  const text = e instanceof Error ? e.message : "";
  if (/memory|allocat|RangeError/i.test(text)) return "The browser ran out of memory. Try a smaller file or close other tabs.";
  // Engine messages can quote values; they are not shown.
  return "Something went wrong while processing the file locally. Try again, or try a smaller or simpler file.";
}

export class WorkspaceStore {
  private state: WorkspaceState = { ...INITIAL };
  private listeners = new Set<() => void>();
  private db: SqlEngine | null = null;
  private sheets: SheetReader | null = null;
  private analytics: WorkspaceAnalytics | null = null;
  private generation = 0;
  private dashToken = 0;
  ask: AskSession<WorkspaceAskEngine> | null = null;
  /** Base registry (design tokens, interpretation notes) for workspace labels. */
  baseRegistry: Registry | null = null;

  constructor(private readonly engineFactory: () => SqlEngine = () => new LocalDB()) {}

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<WorkspaceState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  private engine(): SqlEngine {
    if (!this.db) this.db = this.engineFactory();
    return this.db;
  }

  /** Run a step; results of a step started before clear() are discarded. */
  private async step<T>(busy: Busy, fn: (gen: number) => Promise<T>): Promise<T | undefined> {
    const gen = this.generation;
    this.set({ busy, error: null });
    try {
      const out = await fn(gen);
      if (gen !== this.generation) return undefined;
      return out;
    } catch (e) {
      if (gen === this.generation) this.set({ error: message(e) });
      return undefined;
    } finally {
      if (gen === this.generation) this.set({ busy: null });
    }
  }

  chooseWorkflow(choice: WorkflowKey | "unsure") {
    const workflow = choice === "unsure" ? null : choice;
    this.set({ choice, workflow, manual: false, ...(this.state.profile && workflow ? { suggestions: suggestMapping(workflow, this.state.profile), mapping: null } : {}) });
  }

  /** Confirm a workflow for a profiled file (after "I'm not sure"). */
  confirmWorkflow(workflow: WorkflowKey) {
    if (!this.state.profile) return;
    this.set({ workflow, choice: this.state.choice ?? workflow, suggestions: suggestMapping(workflow, this.state.profile), mapping: null, model: null, analysisBuilt: false });
  }

  async selectFile(file: File) {
    await this.openBytes(file.name, file.size, () => file.arrayBuffer(), null);
  }

  async loadSample(kind: WorkflowKey) {
    const { SAMPLES } = await import("./samples");
    const s = SAMPLES[kind];
    const bytes = new TextEncoder().encode(s.text);
    this.chooseWorkflow(kind);
    await this.openBytes(s.name, bytes.byteLength, async () => bytes.buffer.slice(0), kind);
  }

  private async openBytes(name: string, size: number, read: () => Promise<ArrayBuffer>, synthetic: WorkflowKey | null) {
    await this.resetData();
    const gen = this.generation;
    await this.step("Reading file", async () => {
      const buffer = await read();
      const kind = detectKind(name, new Uint8Array(buffer.slice(0, 8192)));
      validateSize(kind, size);
      this.set({ busy: "Starting the local analytical engine" });
      const db = this.engine();
      if (db instanceof LocalDB) await db.start();
      if (gen !== this.generation) return;
      this.set({ busy: "Reading file" });
      if (kind === "xlsx") {
        this.sheets?.dispose();
        this.sheets = new SheetReader();
        const sheets = await this.sheets.open(buffer);
        // Start with the largest worksheet (cover and notes sheets are usually small); the user can switch.
        const first = sheets.reduce((best, sh) => (sh.rows > best.rows ? sh : best), sheets[0]);
        this.set({ file: { name, kind, size, sheets, sheet: first.name, rows: 0, columns: 0, synthetic } });
        await this.loadSheetInto(first.name, gen);
        return;
      }
      let loaded;
      if (kind === "parquet") {
        const t = await ParquetReader.convert(buffer);
        if (gen !== this.generation) return;
        loaded = await loadIntoSource(db, kind, { sheetCsv: t.csv, header: t.header, sheet: null });
      } else {
        loaded = await loadIntoSource(db, kind, { bytes: new Uint8Array(buffer) });
      }
      if (gen !== this.generation) return;
      this.set({ file: { name, kind, size, sheets: null, sheet: null, rows: loaded.rows, columns: loaded.names.length, synthetic } });
      await this.profile(loaded.names, gen);
    });
  }

  private async loadSheetInto(sheet: string, gen: number) {
    const s = await this.sheets!.sheet(sheet);
    if (gen !== this.generation) return;
    const loaded = await loadIntoSource(this.engine(), "xlsx", { sheetCsv: s.csv, header: s.header, sheet });
    if (gen !== this.generation) return;
    this.set({ file: { ...this.state.file!, sheet, rows: loaded.rows, columns: loaded.names.length } });
    await this.profile(loaded.names, gen);
  }

  async selectSheet(sheet: string) {
    if (!this.state.file || this.state.file.kind !== "xlsx" || !this.sheets) return;
    this.discardAnalysis();
    this.set({ profile: null, assessment: null, suggestions: null, mapping: null, file: { ...this.state.file, sheet } });
    await this.step("Reading file", (gen) => this.loadSheetInto(sheet, gen));
  }

  private async profile(names: string[], gen: number) {
    this.set({ busy: "Profiling" });
    const profile = await profileSource(this.engine(), names);
    if (gen !== this.generation) return;
    const assessment = assessWorkflow(profile);
    const workflow = this.state.choice && this.state.choice !== "unsure" ? this.state.choice : null;
    this.set({ profile, assessment, workflow, suggestions: workflow ? suggestMapping(workflow, profile) : null, mapping: null });
  }

  mapManually() {
    this.set({ manual: true });
  }

  startMapping() {
    const { profile, workflow, suggestions, mapping } = this.state;
    if (!profile || !workflow || !suggestions) return;
    this.set({ step: "mapping", mapping: mapping && mapping.workflow === workflow ? mapping : initialMapping(workflow, profile, suggestions), mappingNote: null });
  }

  updateMapping(fn: (m: MappingState) => MappingState) {
    if (!this.state.mapping) return;
    this.set({ mapping: fn(this.state.mapping), mappingNote: null });
  }

  importMapping(raw: unknown): ImportOutcome | null {
    const { profile, mapping } = this.state;
    if (!profile || !mapping) return null;
    try {
      const out = applyMappingFile(raw, profile, mapping);
      const ambiguous = out.mapping.workflow === this.state.workflow ? mapping.ambiguous : suggestMapping(out.mapping.workflow, profile).map((s) => s.ambiguous);
      const note = `Mapping applied to ${out.applied} column${out.applied === 1 ? "" : "s"}.${out.missing.length ? ` Not found in this file: ${out.missing.map((c) => `“${c}”`).join(", ")}.` : ""}${out.ignored.length ? ` Ignored: ${out.ignored.map((c) => `“${c}”`).join(", ")}.` : ""}`;
      this.set({ workflow: out.mapping.workflow, suggestions: suggestMapping(out.mapping.workflow, profile), mapping: { ...out.mapping, ambiguous }, mappingNote: note });
      return out;
    } catch (e) {
      this.set({ mappingNote: e instanceof Error ? e.message : "The mapping file could not be read." });
      return null;
    }
  }

  /** Validate the mapping and build the session model (then show the quality review). */
  async confirmMapping() {
    const { mapping, profile } = this.state;
    if (!mapping || !profile) return;
    if (blocking(validateMapping(mapping, profile))) return;
    this.discardAnalysis();
    await this.step("Validating", async (gen) => {
      const model = await buildModel(this.engine(), mapping, profile);
      if (gen !== this.generation) return;
      this.set({ model, builtFrom: JSON.stringify(mapping), step: "quality" });
    });
  }

  /** Build the analysis (dashboard and the "My data" Ask context) from the validated model. */
  async buildAnalysis() {
    const { model, mapping, profile, file } = this.state;
    if (!model || !mapping || !profile || !file) return;
    await this.step("Building analytics", async (gen) => {
      this.analytics?.dispose();
      this.analytics = new WorkspaceAnalytics(this.engine(), model);
      const dashboard = await buildDashboard(this.analytics, model.primary.key, null);
      const summary = await executiveSummary(this.analytics, model.primary.key, null);
      if (gen !== this.generation) return;
      const info = {
        sourceLabel: file.synthetic ? `synthetic ${WORKFLOWS[file.synthetic].short.toLowerCase()} sample (${file.kind.toUpperCase()})` : `your ${file.kind.toUpperCase()} file${file.sheet ? `, worksheet “${file.sheet}”` : ""}`,
        mapping: profile.columns
          .map((c, i) => ({ column: c.name, meaning: mapping.assign[i] ? (roleOf(mapping.workflow, mapping.assign[i]!)?.label ?? "") : "" }))
          .filter((x) => x.meaning),
      };
      this.ask?.clear();
      this.ask = new AskSession(new WorkspaceAskEngine(this.analytics, info));
      if (this.baseRegistry) {
        askBridge.connect({ session: this.ask, registry: workspaceRegistry(this.baseRegistry, model), workflowLabel: WORKFLOWS[model.workflow].label, sourceLabel: info.sourceLabel });
      }
      this.set({ analysisBuilt: true, metricKey: model.primary.key, filter: null, dashboard, summary, step: "analysis" });
    });
  }

  private async refreshDashboard(metricKey: string, filter: Filter | null) {
    if (!this.analytics) return;
    const token = ++this.dashToken;
    const gen = this.generation;
    this.set({ metricKey, filter, dashboardBusy: true, error: null });
    try {
      const dashboard = await buildDashboard(this.analytics, metricKey, filter);
      const summary = await executiveSummary(this.analytics, metricKey, filter);
      if (token === this.dashToken && gen === this.generation) this.set({ dashboard, summary });
    } catch (e) {
      if (gen === this.generation) this.set({ error: message(e) });
    } finally {
      if (token === this.dashToken && gen === this.generation) this.set({ dashboardBusy: false });
    }
  }

  setMetric(metricKey: string) {
    void this.refreshDashboard(metricKey, this.state.filter);
  }

  setFilter(filter: Filter | null) {
    void this.refreshDashboard(this.state.metricKey ?? this.state.model!.primary.key, filter);
  }

  goto(step: Step) {
    const s = this.state;
    if (step === "mapping" && !s.mapping) return;
    if (step === "quality" && !s.model) return;
    if (step === "analysis" && !s.analysisBuilt) return;
    this.set({ step, error: null });
  }

  /** Save the mapping (column names, roles, workflow configuration and targets; no values). */
  downloadMapping() {
    const { mapping, profile, workflow } = this.state;
    if (!mapping || !profile) return;
    download(`h-analyze-mapping-${workflow ?? mapping.workflow}.json`, JSON.stringify(mappingFile(mapping, profile), null, 2) + "\n", "application/json");
  }

  /** Save the aggregate analysis summary (no source rows). */
  async downloadSummary(format: "json" | "csv") {
    const { mapping, profile, file } = this.state;
    if (!this.analytics || !mapping || !profile || !file) return;
    try {
      const out = await analysisSummary(this.analytics, mapping, profile, { kind: file.kind, sheet: file.sheet, synthetic: !!file.synthetic });
      const base = `h-analyze-analysis-summary-${mapping.workflow}`;
      if (format === "json") download(`${base}.json`, JSON.stringify(out.json, null, 2) + "\n", "application/json");
      else download(`${base}.csv`, out.csv, "text/csv");
    } catch (e) {
      this.set({ error: message(e) });
    }
  }

  /** The mapping has changed since the model was built (analysis must be rebuilt). */
  get stale(): boolean {
    return !!this.state.model && this.state.builtFrom !== JSON.stringify(this.state.mapping);
  }

  private discardAnalysis() {
    this.analytics?.dispose();
    this.analytics = null;
    this.ask?.clear();
    this.ask = null;
    askBridge.disconnect();
    this.set({ model: null, builtFrom: null, analysisBuilt: false, dashboard: null, metricKey: null, filter: null });
  }

  /** Forget the current file but keep the engine (choosing another file). */
  private async resetData() {
    this.discardAnalysis();
    this.generation++;
    this.set({ file: null, profile: null, assessment: null, suggestions: null, mapping: null, mappingNote: null, manual: false, error: null, step: "data" });
    try {
      await this.db?.run("DROP TABLE IF EXISTS ws_source; DROP TABLE IF EXISTS ws_raw;");
    } catch {
      /* engine not started yet */
    }
  }

  /** Clear workspace: release tables, files and workers; forget everything; back to the start. */
  async clear() {
    this.generation++;
    this.dashToken++;
    this.analytics?.dispose();
    this.analytics = null;
    this.ask?.clear();
    this.ask = null;
    askBridge.disconnect();
    this.sheets?.dispose();
    this.sheets = null;
    const db = this.db;
    this.db = null;
    this.state = { ...INITIAL };
    for (const l of this.listeners) l();
    await db?.dispose();
  }
}

export const workspace = new WorkspaceStore();
