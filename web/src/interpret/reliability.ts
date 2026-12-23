// Data reliability (ADR-012): a deterministic, documented assessment of how much the data behind a
// result can bear. It is NOT statistical confidence and NOT calculation verification. The level is
// the lowest level any rule assigns (statistical-contract.yml: reliability); inputs a pipeline
// cannot assess are listed as "not assessed" and never lower the level.
import type { Result } from "../data/types";
import { fmtCount, fmtShare } from "../workspace/format";
import type { WorkspaceModel } from "../workspace/model";
import { GROUP_RELIABILITY, RELIABILITY_RULES } from "./contract";

export type Level = "strong" | "moderate" | "limited";
export const LEVELS: Level[] = ["strong", "moderate", "limited"];
export const LEVEL_LABEL: Record<Level, string> = { strong: "Strong", moderate: "Moderate", limited: "Limited" };

export interface ReliabilityInputs {
  eligible_n: number | null;
  exclusion_rate: number | null;
  missing_timestamp_rate: number | null;
  duplicate_rate: number | null;
  chronology_invalid_rate: number | null;
  unresolved_mapping: number | null;
}

export interface Reliability {
  level: Level;
  label: string;
  inputs: ReliabilityInputs;
  /** Rules that lowered the level, in plain language. */
  reasons: string[];
  notAssessed: string[];
  /** "Strong — 2,841 eligible tests, 2.1% excluded, no unresolved mapping issues." */
  summary: string;
}

const INPUT_LABEL: Record<keyof ReliabilityInputs, string> = {
  eligible_n: "eligible records",
  exclusion_rate: "excluded share",
  missing_timestamp_rate: "missing or unreadable timestamps",
  duplicate_rate: "duplicate records",
  chronology_invalid_rate: "invalid event order",
  unresolved_mapping: "unresolved mapping questions",
};

function ruleLevel(key: keyof ReliabilityInputs, v: number): number {
  const rule = RELIABILITY_RULES[key] as Record<string, number>;
  let lvl = 0;
  if ("limited_below" in rule && v < rule.limited_below) lvl = 2;
  else if ("moderate_below" in rule && v < rule.moderate_below) lvl = 1;
  if ("limited_from" in rule && v >= rule.limited_from) lvl = 2;
  else if ("moderate_from" in rule && v >= rule.moderate_from) lvl = Math.max(lvl, 1);
  return lvl;
}

export function reliabilityLevel(inputs: ReliabilityInputs): Level {
  let worst = 0;
  for (const key of Object.keys(RELIABILITY_RULES) as (keyof ReliabilityInputs)[]) {
    const v = inputs[key];
    if (v !== null && v !== undefined) worst = Math.max(worst, ruleLevel(key, v));
  }
  return LEVELS[worst];
}

function describe(key: keyof ReliabilityInputs, v: number): string {
  if (key === "eligible_n") return `${fmtCount(v)} eligible records`;
  if (key === "unresolved_mapping") return `${fmtCount(v)} unresolved mapping question${v === 1 ? "" : "s"}`;
  return `${INPUT_LABEL[key]} ${fmtShare(v)}`;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function assessReliability(inputs: ReliabilityInputs, unitPlural = "records"): Reliability {
  const level = reliabilityLevel(inputs);
  const reasons: string[] = [];
  const notAssessed: string[] = [];
  for (const key of Object.keys(RELIABILITY_RULES) as (keyof ReliabilityInputs)[]) {
    const v = inputs[key];
    if (v === null || v === undefined) notAssessed.push(INPUT_LABEL[key]);
    else if (ruleLevel(key, v) > 0) reasons.push(`${capitalise(describe(key, v))}: ${LEVEL_LABEL[LEVELS[ruleLevel(key, v)]]} under the documented thresholds.`);
  }
  const parts: string[] = [];
  if (inputs.eligible_n !== null) parts.push(`${fmtCount(inputs.eligible_n)} eligible ${unitPlural}`);
  if (inputs.exclusion_rate !== null) parts.push(`${fmtShare(inputs.exclusion_rate)} excluded`);
  for (const key of ["missing_timestamp_rate", "duplicate_rate", "chronology_invalid_rate"] as const) {
    const v = inputs[key];
    if (v !== null && ruleLevel(key, v) > 0) parts.push(describe(key, v));
  }
  if (inputs.unresolved_mapping === 0) parts.push("no unresolved mapping issues");
  else if (inputs.unresolved_mapping) parts.push(describe("unresolved_mapping", inputs.unresolved_mapping));
  return { level, label: LEVEL_LABEL[level], inputs, reasons, notAssessed, summary: `${LEVEL_LABEL[level]} — ${parts.join(", ")}.` };
}

/** Workspace inputs, from the confirmed mapping's quality summary (contract: reliability inputs). */
export function workspaceReliabilityInputs(model: WorkspaceModel): ReliabilityInputs {
  const q = model.quality;
  const p = model.primary;
  const src = q.sourceRows || 1;
  const pop = q.population || 1;
  const rows = (pred: (code: string, metric: string | null) => boolean) => q.reasons.filter((r) => pred(r.code, r.metric)).reduce((k, r) => k + r.rows, 0);
  return {
    eligible_n: p.eligible,
    exclusion_rate: q.excluded / src,
    missing_timestamp_rate: rows((c, m) => m === p.key && (c.startsWith("missing:") || c.startsWith("malformed:"))) / pop,
    duplicate_rate: rows((c) => c === "duplicate_record" || c === "conflicting_duplicate") / src,
    chronology_invalid_rate: rows((c, m) => (m === p.key && c.startsWith("negative_duration:")) || c === "out_of_sequence") / pop,
    unresolved_mapping: 0,
  };
}

export function workspaceReliability(model: WorkspaceModel, unitPlural: string): Reliability {
  return assessReliability(workspaceReliabilityInputs(model), unitPlural);
}

/** Published results: eligible n and exclusion rate from the governed quality context. */
export function publishedReliability(result: Result | undefined, unitPlural = "workflows"): Reliability | null {
  const q = result?.quality_context;
  if (!q?.available || q.eligible?.value === null || q.eligible?.value === undefined) return null;
  return assessReliability(
    {
      eligible_n: q.eligible.value,
      exclusion_rate: q.exclusion_rate?.value ?? null,
      missing_timestamp_rate: null,
      duplicate_rate: null,
      chronology_invalid_rate: null,
      unresolved_mapping: null,
    },
    unitPlural,
  );
}

/** A group's own reliability: its n, never better than the dataset's level. */
export function groupReliability(n: number, dataset: Level): Level {
  const lvl = n < GROUP_RELIABILITY.limited_below ? 2 : n < GROUP_RELIABILITY.moderate_below ? 1 : 0;
  return LEVELS[Math.max(lvl, LEVELS.indexOf(dataset))];
}
