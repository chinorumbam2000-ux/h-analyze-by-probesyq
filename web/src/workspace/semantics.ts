// Healthcare workflow semantics of the Healthcare Data Workspace (ADR-011).
// Uploaded data is interpreted only through these two templates: laboratory turnaround time
// and ED / encounter flow. A column becomes a workflow field only when the user confirms the
// mapping; suggestions below are candidates, never decisions.

export type WorkflowKey = "lab" | "ed";
export type RoleKind = "identifier" | "dimension" | "timestamp";

export interface RoleDef {
  key: string;
  kind: RoleKind;
  label: string;
  /** Plain-language meaning shown when the user confirms a timestamp. */
  meaning?: string;
  /** Column-name phrases (normalised, without trailing time words) that suggest this role. */
  synonyms: string[];
  required?: boolean;
  /** Timestamp that only exists for some workflows (e.g. admission): missing is "not applicable", not a defect. */
  conditional?: boolean;
}

export interface SpanDef {
  start: string;
  end: string;
  label: string;
}

export interface WorkflowDef {
  key: WorkflowKey;
  label: string;
  short: string;
  description: string;
  unit: string;
  unitPlural: string;
  /** What one analysed record is. */
  grain: string;
  roles: RoleDef[];
  /** Named spans that are reported when both timestamps are mapped (besides consecutive stages). */
  spans: SpanDef[];
  /** Roles combined into the workflow key (duplicates are judged on this key). */
  keyRoles: string[];
  primaryLabel: string;
}

const LAB_ROLES: RoleDef[] = [
  { key: "specimen_id", kind: "identifier", label: "Specimen / order ID", required: true, synonyms: ["specimen id", "specimen", "specimen no", "specimen number", "sample id", "accession", "accession id", "accession number", "order id", "lab order id", "lab id", "order number", "requisition", "barcode", "workflow id", "test id", "result id"] },
  { key: "encounter_id", kind: "identifier", label: "Encounter ID", synonyms: ["encounter id", "encounter", "visit id", "visit", "csn", "admission id", "episode id", "stay id"] },
  { key: "test", kind: "dimension", label: "Test", synonyms: ["test", "test name", "test code", "analyte", "assay", "lab test", "procedure", "orderable", "order name", "item", "panel"] },
  { key: "test_category", kind: "dimension", label: "Test category", synonyms: ["test category", "category", "test group", "section", "lab section", "discipline", "fluid", "test type", "specialty"] },
  { key: "priority", kind: "dimension", label: "Priority", synonyms: ["priority", "lab priority", "urgency", "stat", "order priority", "stat flag", "priority code"] },
  { key: "care_unit", kind: "dimension", label: "Care unit / location", synonyms: ["care unit", "unit", "location", "ward", "nursing unit", "patient location", "ordering location", "service location"] },
  { key: "department", kind: "dimension", label: "Department", synonyms: ["department", "dept", "ordering department", "service", "clinic", "ordering service"] },
  { key: "shift", kind: "dimension", label: "Shift", synonyms: ["shift", "work shift", "lab shift"] },
  { key: "order_time", kind: "timestamp", label: "Order placed", meaning: "When the test was ordered", synonyms: ["order", "ordered", "order placed", "order entry", "request", "requested", "order date"] },
  { key: "collection_time", kind: "timestamp", label: "Specimen collected", meaning: "When the specimen was collected from the patient", synonyms: ["collection", "collected", "collect", "coll", "drawn", "draw", "specimen collected", "specimen collection", "sample collected", "collection date"] },
  { key: "receipt_time", kind: "timestamp", label: "Received in laboratory", meaning: "When the laboratory received or accessioned the specimen", synonyms: ["receipt", "received", "receive", "recv", "lab received", "in lab", "accessioned", "accession", "logged in", "login"] },
  { key: "analysis_start_time", kind: "timestamp", label: "Analysis started", meaning: "When analysis of the specimen started", synonyms: ["analysis start", "analysis started", "in progress", "testing start", "run start", "processing start", "started"] },
  { key: "result_time", kind: "timestamp", label: "Result available", meaning: "When the result became available (resulted)", synonyms: ["result available", "resulted", "result", "results", "reported", "report", "result reported"] },
  { key: "verification_time", kind: "timestamp", label: "Result verified", meaning: "When the result was verified or authorised", synonyms: ["verified", "verification", "verify", "authorised", "authorized", "authorization", "validated", "validation", "signed", "final", "finalized", "released"] },
  { key: "interface_time", kind: "timestamp", label: "Result transmitted", meaning: "When the result was transmitted to the EHR or another system", synonyms: ["interface", "transmitted", "transmission", "sent", "sent to ehr", "ehr", "interfaced", "delivered", "posted"] },
];

const ED_ROLES: RoleDef[] = [
  { key: "encounter_id", kind: "identifier", label: "Encounter ID", required: true, synonyms: ["encounter id", "encounter", "visit id", "visit", "csn", "ed visit id", "stay id", "episode id", "case id", "attendance id", "workflow id"] },
  { key: "department", kind: "dimension", label: "Department", synonyms: ["department", "dept", "ed", "emergency department", "site", "facility", "campus"] },
  { key: "encounter_type", kind: "dimension", label: "Encounter type", synonyms: ["encounter type", "visit type", "patient class", "patient type", "class", "track", "stream"] },
  { key: "acuity", kind: "dimension", label: "Acuity", synonyms: ["acuity", "esi", "esi level", "triage level", "triage category", "triage acuity", "severity", "ctas", "ats", "priority"] },
  { key: "arrival_mode", kind: "dimension", label: "Arrival mode", synonyms: ["arrival mode", "mode of arrival", "arrival method", "arrived by", "transport", "means of arrival"] },
  { key: "disposition", kind: "dimension", label: "Disposition", synonyms: ["disposition", "ed disposition", "outcome", "discharge disposition", "dispo", "destination"] },
  { key: "care_unit", kind: "dimension", label: "Care unit / area", synonyms: ["care unit", "unit", "area", "zone", "bed area", "location", "pod"] },
  { key: "arrival_time", kind: "timestamp", label: "Arrival", meaning: "When the patient arrived or was registered", synonyms: ["arrival", "arrived", "arrive", "registration", "registered", "check in", "checkin", "presentation", "door", "admit ed", "intime", "in"] },
  { key: "triage_time", kind: "timestamp", label: "Triage", meaning: "When triage started or was completed", synonyms: ["triage", "triaged", "triage start", "triage complete"] },
  { key: "provider_time", kind: "timestamp", label: "Provider assessment", meaning: "When a provider (physician or practitioner) first saw the patient", synonyms: ["provider", "provider seen", "seen", "md", "physician", "doctor", "clinician", "first provider", "seen by provider", "provider assigned", "md seen"] },
  { key: "diagnostic_time", kind: "timestamp", label: "Diagnostic event", meaning: "When the first diagnostic order or result occurred", synonyms: ["diagnostic", "diagnostics", "first order", "first lab", "imaging", "first diagnostic"] },
  { key: "disposition_time", kind: "timestamp", label: "Disposition decision", meaning: "When the disposition decision was made (admit or discharge decision)", synonyms: ["disposition", "dispo", "decision", "decision to admit", "dta", "disposition decision", "admit decision"] },
  { key: "admission_time", kind: "timestamp", label: "Admission", meaning: "When the patient was admitted as an inpatient (only for admitted encounters)", conditional: true, synonyms: ["admission", "admitted", "admit", "inpatient admit", "admit order", "bed assigned"] },
  { key: "departure_time", kind: "timestamp", label: "Departure", meaning: "When the patient left the ED (discharge or transfer out)", synonyms: ["departure", "departed", "depart", "left", "left ed", "exit", "out", "outtime", "discharge", "discharged", "ed discharge", "checkout", "check out"] },
];

export const WORKFLOWS: Record<WorkflowKey, WorkflowDef> = {
  lab: {
    key: "lab",
    label: "Laboratory workflow",
    short: "Laboratory",
    description: "Analyze laboratory turnaround time and operational performance.",
    unit: "test",
    unitPlural: "tests",
    grain: "one test on one specimen (specimen ID + test)",
    roles: LAB_ROLES,
    spans: [
      { start: "collection_time", end: "result_time", label: "Collection → Result available" },
      { start: "order_time", end: "result_time", label: "Order → Result available" },
      { start: "receipt_time", end: "result_time", label: "Receipt → Result available (in-lab)" },
      { start: "collection_time", end: "verification_time", label: "Collection → Result verified" },
    ],
    keyRoles: ["specimen_id", "test"],
    primaryLabel: "turnaround time",
  },
  ed: {
    key: "ed",
    label: "ED / encounter workflow",
    short: "ED / encounter",
    description: "Analyze patient-flow and encounter turnaround times.",
    unit: "encounter",
    unitPlural: "encounters",
    grain: "one encounter (encounter ID)",
    roles: ED_ROLES,
    spans: [
      { start: "arrival_time", end: "departure_time", label: "Length of stay (Arrival → Departure)" },
      { start: "arrival_time", end: "triage_time", label: "Arrival → Triage" },
      { start: "arrival_time", end: "provider_time", label: "Arrival → Provider" },
      { start: "arrival_time", end: "disposition_time", label: "Arrival → Disposition decision" },
      { start: "arrival_time", end: "admission_time", label: "Arrival → Admission" },
      { start: "admission_time", end: "departure_time", label: "Admission → Departure" },
    ],
    keyRoles: ["encounter_id"],
    primaryLabel: "length of stay",
  },
};

/** Columns whose name or values suggest personal information. Excluded from analysis and previews. */
export const SENSITIVE_NAME_PATTERNS: { pattern: RegExp; label: string }[] = [
  { pattern: /\b(patient|pt|first|last|given|family|full|middle|maiden)\s*name\b|^name$|\bsurname\b|\bfirstname\b|\blastname\b|\bpatientname\b/, label: "person name" },
  { pattern: /\bmrn\b|\bmedical\s*record\b|\bmed\s*rec\b|\bhospital\s*number\b|\bnhs\s*(number|no)\b|\bhealth\s*card\b|\bpatient\s*id\b|\bpatientid\b|\bpatient\s*number\b|\bpid\b|\bumrn\b|\bempi\b/, label: "medical record number / patient identifier" },
  { pattern: /\bssn\b|\bsocial\s*security\b|\bsin\b|\bnational\s*(id|insurance)\b|\bpassport\b|\bdriver'?s?\s*licen[cs]e\b/, label: "government identifier" },
  { pattern: /\baddress\b|\bstreet\b|\baddr\b|\bzip\b|\bpostal\b|\bpostcode\b|\bpost\s*code\b/, label: "address" },
  { pattern: /\bphone\b|\btelephone\b|\btel\b|\bmobile\b|\bfax\b/, label: "phone number" },
  { pattern: /\bemail\b|\be\s*mail\b/, label: "email address" },
  { pattern: /\bdob\b|\bdate\s*of\s*birth\b|\bbirth\s*date\b|\bbirthdate\b|\bbirthday\b|\bborn\b/, label: "date of birth" },
  { pattern: /\binsurance\s*(id|number|no)\b|\bmember\s*id\b|\bpolicy\s*(number|no)\b|\bmedicare\b|\bmedicaid\b/, label: "insurance identifier" },
];

export function roleOf(workflow: WorkflowKey, key: string): RoleDef | undefined {
  return WORKFLOWS[workflow].roles.find((r) => r.key === key);
}

export function timestampRoles(workflow: WorkflowKey): RoleDef[] {
  return WORKFLOWS[workflow].roles.filter((r) => r.kind === "timestamp");
}

/** Lower case, split camelCase and separators, drop trailing time words ("collection_dt" -> "collection"). */
export function normalizeName(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const TIME_WORDS = new Set(["time", "times", "ts", "datetime", "dt", "dttm", "date", "timestamp", "at", "tm", "stamp", "on", "when"]);

export function stripTimeWords(normalized: string): string {
  const words = normalized.split(" ").filter((w) => w && !TIME_WORDS.has(w));
  return words.join(" ");
}
