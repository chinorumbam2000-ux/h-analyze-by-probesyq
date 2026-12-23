// Shared helpers for the workspace unit tests: CSV builders and the pipeline from text to
// analytics, run on the real DuckDB-Wasm engine (Node build).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { WorkspaceAnalytics } from "../../../src/workspace/analytics";
import type { SqlEngine } from "../../../src/workspace/db";
import { loadIntoSource } from "../../../src/workspace/ingest";
import type { MappingState } from "../../../src/workspace/mapping";
import { initialMapping } from "../../../src/workspace/mapping";
import { buildModel } from "../../../src/workspace/model";
import { profileSource } from "../../../src/workspace/profile";
import type { WorkflowKey } from "../../../src/workspace/semantics";
import { suggestMapping } from "../../../src/workspace/suggest";

export const SAMPLE_DIR = resolve(__dirname, "../../../../data/fixtures/synthetic/workspace");
export const sample = (name: string) => readFileSync(resolve(SAMPLE_DIR, name), "utf-8");

export const bytes = (text: string) => new TextEncoder().encode(text);

/** "YYYY-MM-DD HH:MM:SS" for a minute offset from 2026-01-05 08:00 UTC. */
export function at(minutes: number): string {
  return new Date(Date.UTC(2026, 0, 5, 8, 0) + minutes * 60_000).toISOString().slice(0, 19).replace("T", " ");
}

export function csv(header: string[], rows: (string | number | null)[][]): string {
  return [header.join(","), ...rows.map((r) => r.map((v) => (v === null ? "" : String(v))).join(","))].join("\n") + "\n";
}

export async function profileText(db: SqlEngine, text: string) {
  const loaded = await loadIntoSource(db, "csv", { bytes: bytes(text) });
  return { loaded, profile: await profileSource(db, loaded.names) };
}

/** Text → profile → suggested mapping (optionally adjusted) → model → analytics. */
export async function pipeline(db: SqlEngine, text: string, workflow: WorkflowKey, adjust?: (m: MappingState, names: string[]) => void) {
  const { profile } = await profileText(db, text);
  const suggestions = suggestMapping(workflow, profile);
  const mapping = initialMapping(workflow, profile, suggestions);
  adjust?.(
    mapping,
    profile.columns.map((c) => c.name),
  );
  const model = await buildModel(db, mapping, profile);
  return { profile, suggestions, mapping, model, analytics: new WorkspaceAnalytics(db, model) };
}

/** Assign a role to a column by name (and confirm it, as the user would for an ambiguous name). */
export function setRole(m: MappingState, names: string[], column: string, role: string | null) {
  const i = names.indexOf(column);
  if (i < 0) throw new Error(`no column ${column}`);
  m.assign[i] = role;
  m.confirmed[i] = true;
}
