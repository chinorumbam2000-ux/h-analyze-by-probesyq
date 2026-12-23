// Board-readable wording (ADR-012, docs/interpretation.md). Data-quality reasons are described in
// plain operational language; the technical code stays available in the detail view.
import type { WorkflowKey } from "../workspace/semantics";
import { roleOf } from "../workspace/semantics";
import { FORBIDDEN_WORDS } from "./contract";

const lc = (s: string | undefined, fallback: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : fallback);
const uc = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A data-quality reason code in board-readable language ("End time occurs before start time: …"). */
export function qualityLabel(code: string, model: { workflow: WorkflowKey; metrics: { key: string; label: string }[] }): string {
  const [kind, arg] = code.split(":");
  const role = arg ? lc(roleOf(model.workflow, arg)?.label, arg) : "";
  const metric = arg ? (model.metrics.find((m) => m.key === arg)?.label ?? arg) : "";
  switch (kind) {
    case "missing_identifier":
      return "Record identifier is missing";
    case "duplicate_record":
      return "Record appears more than once (exact repeat)";
    case "conflicting_duplicate":
      return "Same record identifier with conflicting values";
    case "missing":
      return `Required ${role} is missing`;
    case "malformed":
      return `${uc(role)} could not be read as a date and time`;
    case "not_applicable":
      return `No ${role} recorded (not applicable to this record)`;
    case "negative_duration":
      return `End time occurs before start time (${metric})`;
    case "zero_duration":
      return `Start and end times are identical (${metric})`;
    case "extreme_duration":
      return `Duration far above the typical range (${metric})`;
    case "out_of_sequence":
      return "Workflow events recorded out of order";
    default:
      return code;
  }
}

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const FORBIDDEN = new RegExp(`(^|[^\\p{L}])(${FORBIDDEN_WORDS.map(escape).join("|")})(?=$|[^\\p{L}])`, "iu");

/** The first forbidden word or phrase in a text, or null (contract: interpretation.forbidden_words). */
export function forbiddenWord(text: string): string | null {
  const m = FORBIDDEN.exec(text);
  return m ? m[2] : null;
}
