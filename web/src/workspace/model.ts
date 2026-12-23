// The workspace session model (ADR-011): the confirmed mapping normalised into in-memory
// DuckDB tables. This is NOT dbt: it is a fixed set of SQL statements generated from the
// mapping, mirroring the published model's concepts (workflows, events, stage durations,
// eligibility, quality flags). Bad rows are never removed silently: every exclusion and flag
// has a reason code, and ready + flagged + excluded always equals the source row count.
//
//   ws_source                 the file, as text (one row per source row, _row = position)
//   ws_workflows              one row per source row: workflow key, dimensions, parsed timestamps
//   ws_rows                   row-level exclusion (missing identifier, duplicate, conflicting key)
//   ws_events                 one row per mapped workflow event (view)
//   ws_stage_durations        one row per source row and metric: minutes and eligibility status
//   ws_quality_flags          every exclusion and flag with its reason code
//   ws_turnaround_times       eligible durations with dimensions (analysis input)
//   ws_dimensions             dimension values and their record counts
import type { SqlEngine } from "./db";
import type { MappingState, MetricDef } from "./mapping";
import { columnFor, deriveMetrics, mappedRoles } from "./mapping";
import type { DatasetProfile } from "./profile";
import { parseExpr } from "./profile";
import type { WorkflowKey } from "./semantics";
import { WORKFLOWS, roleOf } from "./semantics";

export const NONE = "__none__";
export const NOT_RECORDED = "Not recorded";

export interface WorkspaceDimension {
  key: string;
  label: string;
  /** Derived from a timestamp (hour of day, day of week, week, month). */
  derived: boolean;
  calendar: boolean;
  values: { value: string; label: string; n: number }[];
}

export interface ReasonCount {
  code: string;
  label: string;
  action: "excluded" | "flagged" | "not_applicable";
  scope: "row" | "measure";
  metric: string | null;
  rows: number;
}

export interface QualitySummary {
  sourceRows: number;
  ready: number;
  flagged: number;
  excluded: number;
  /** Rows kept for analysis after row-level exclusions (the population of every measure). */
  population: number;
  reasons: ReasonCount[];
  rowExclusions: Record<string, number>;
}

export interface WorkspaceMetric extends MetricDef {
  workflow: WorkflowKey;
  startLabel: string;
  endLabel: string;
  unit: "minutes";
  population: number;
  eligible: number;
  flagged: number;
  exclusions: { code: string; label: string; rows: number }[];
  eligibleLabel: string;
  allowedDimensions: string[];
  limitations: string[];
  target: number | null;
  targetLabel: string | null;
}

export interface StageRow {
  metric: string;
  label: string;
  share: number;
  meanMinutes: number;
  medianMinutes: number;
}

export interface StageContribution {
  completePaths: number;
  totalMeanMinutes: number;
  stages: StageRow[];
}

export interface WorkspaceModel {
  workflow: WorkflowKey;
  metrics: WorkspaceMetric[];
  primary: WorkspaceMetric;
  dimensions: WorkspaceDimension[];
  quality: QualitySummary;
  stages: StageContribution | null;
  calendar: boolean;
}

/** Minimum complete paths before a "largest share of time" statement is made. */
export const MIN_PATHS_FOR_BOTTLENECK = 20;

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

function reasonLabel(code: string, workflow: WorkflowKey, metrics: MetricDef[]): string {
  const [kind, arg] = code.split(":");
  const role = arg ? roleOf(workflow, arg)?.label : undefined;
  const metric = arg ? metrics.find((m) => m.key === arg)?.label : undefined;
  switch (kind) {
    case "missing_identifier":
      return "Missing identifier";
    case "duplicate_record":
      return "Duplicate record (exact repeat; first kept)";
    case "conflicting_duplicate":
      return "Same workflow key with conflicting values";
    case "missing":
      return `Missing timestamp: ${role}`;
    case "malformed":
      return `Unreadable timestamp: ${role}`;
    case "not_applicable":
      return `Not applicable: no ${role?.toLowerCase()} recorded`;
    case "negative_duration":
      return `Negative duration (end before start): ${metric}`;
    case "zero_duration":
      return `Zero duration (identical timestamps): ${metric}`;
    case "extreme_duration":
      return `Statistical outlier (far above typical, log-scale IQR rule): ${metric}`;
    case "out_of_sequence":
      return "Workflow events out of sequence";
    default:
      return code;
  }
}

/** Build every session table for a confirmed mapping and summarise quality. */
export async function buildModel(db: SqlEngine, m: MappingState, profile: DatasetProfile): Promise<WorkspaceModel> {
  const wf = WORKFLOWS[m.workflow];
  const tsRoles = mappedRoles(m, "timestamp");
  const dimRoles = mappedRoles(m, "dimension");
  const metricDefs = deriveMetrics(m.workflow, tsRoles.map((r) => r.key));
  const col = (role: string) => profile.columns[columnFor(m, role)!].sql;

  // Workflow key: identifier (+ test for laboratory work, when mapped).
  const keyParts = wf.keyRoles.filter((r) => columnFor(m, r) !== null);
  const idCol = col(wf.roles.find((r) => r.required)!.key);
  const keyExpr = keyParts.length > 1 ? `CASE WHEN ${idCol} IS NULL THEN NULL ELSE concat_ws(' | ', ${keyParts.map(col).join(", ")}) END` : idCol;
  const selects = [`_row`, `${keyExpr} AS workflow_id`];
  for (const r of dimRoles) selects.push(`${col(r.key)} AS d_${r.key}`);
  for (const r of tsRoles) {
    const i = columnFor(m, r.key)!;
    selects.push(`${col(r.key)} AS raw_${r.key}`, `${parseExpr(col(r.key), m.formats[i] ?? "iso")} AS t_${r.key}`);
  }
  const fingerprint = [keyExpr, ...dimRoles.map((r) => col(r.key)), ...tsRoles.map((r) => col(r.key))];
  await db.run(`
    CREATE OR REPLACE TABLE ws_workflows AS SELECT ${selects.join(", ")}, hash(${fingerprint.join(", ")}) AS fp FROM ws_source;
    CREATE OR REPLACE TABLE ws_rows AS
      WITH r AS (SELECT _row, workflow_id, fp, row_number() OVER (PARTITION BY fp ORDER BY _row) AS fp_rank FROM ws_workflows),
           v AS (SELECT workflow_id, count(DISTINCT fp) AS variants FROM ws_workflows WHERE workflow_id IS NOT NULL GROUP BY workflow_id)
      SELECT r._row,
        CASE WHEN r.workflow_id IS NULL THEN 'missing_identifier'
             WHEN r.fp_rank > 1 THEN 'duplicate_record'
             WHEN v.variants > 1 THEN 'conflicting_duplicate'
             ELSE NULL END AS row_exclusion
      FROM r LEFT JOIN v USING (workflow_id);
    CREATE OR REPLACE VIEW ws_events AS ${tsRoles.map((r) => `SELECT _row, workflow_id, ${lit(r.key)} AS event, t_${r.key} AS event_time FROM ws_workflows WHERE t_${r.key} IS NOT NULL`).join(" UNION ALL ")};
  `);

  // Stage durations: one row per source row and metric, with an eligibility status.
  const statusExpr = (d: MetricDef) => {
    const s = roleOf(m.workflow, d.start)!;
    const e = roleOf(m.workflow, d.end)!;
    return `CASE WHEN rs.row_exclusion IS NOT NULL THEN rs.row_exclusion
      ${s.conditional ? `WHEN w.raw_${d.start} IS NULL THEN 'not_applicable:${d.start}'` : ""}
      ${e.conditional ? `WHEN w.raw_${d.end} IS NULL THEN 'not_applicable:${d.end}'` : ""}
      WHEN w.raw_${d.start} IS NULL THEN 'missing:${d.start}'
      WHEN w.raw_${d.end} IS NULL THEN 'missing:${d.end}'
      WHEN w.t_${d.start} IS NULL THEN 'malformed:${d.start}'
      WHEN w.t_${d.end} IS NULL THEN 'malformed:${d.end}'
      WHEN w.t_${d.end} < w.t_${d.start} THEN 'negative_duration:${d.key}'
      ELSE 'eligible' END`;
  };
  await db.run(`
    CREATE OR REPLACE TABLE ws_stage_durations AS
    ${metricDefs
      .map(
        (d) => `SELECT w._row, ${lit(d.key)} AS metric, w.t_${d.start} AS start_time, w.t_${d.end} AS end_time,
          date_diff('second', w.t_${d.start}, w.t_${d.end}) / 60.0 AS minutes, ${statusExpr(d)} AS status
        FROM ws_workflows w JOIN ws_rows rs USING (_row)`,
      )
      .join(" UNION ALL ")};
  `);

  const primary = metricDefs.find((d) => d.primary)!;
  // Flags: kept in the analysis, listed for review.
  await db.run(`
    CREATE OR REPLACE TABLE ws_quality_flags AS
    -- Outlier fence on the log scale (turnaround times are right-skewed): Q3 + 3 x IQR of ln(minutes).
    WITH logq AS (
      SELECT metric, quantile_cont(ln(greatest(minutes, 1)), 0.25) AS q1, quantile_cont(ln(greatest(minutes, 1)), 0.75) AS q3
      FROM ws_stage_durations WHERE status = 'eligible' GROUP BY metric
    ),
    fences AS (SELECT metric, exp(q3 + 3 * (q3 - q1)) AS upper FROM logq)
    SELECT _row, row_exclusion AS reason, 'excluded' AS action, 'row' AS scope, NULL AS metric FROM ws_rows WHERE row_exclusion IS NOT NULL
    UNION ALL
    SELECT d._row, d.status, CASE WHEN d.status LIKE 'not_applicable:%' THEN 'not_applicable' ELSE 'excluded' END, 'measure', d.metric
      FROM ws_stage_durations d JOIN ws_rows rs USING (_row)
      WHERE d.status <> 'eligible' AND rs.row_exclusion IS NULL
    UNION ALL
    SELECT d._row, 'zero_duration:' || d.metric, 'flagged', 'measure', d.metric FROM ws_stage_durations d WHERE d.status = 'eligible' AND d.minutes = 0
    UNION ALL
    SELECT d._row, 'extreme_duration:' || d.metric, 'flagged', 'measure', d.metric
      FROM ws_stage_durations d JOIN fences f USING (metric) WHERE d.status = 'eligible' AND d.minutes > f.upper AND f.upper > 0
    UNION ALL
    SELECT p._row, 'out_of_sequence', 'flagged', 'row', ${lit(primary.key)}
      FROM ws_stage_durations p
      WHERE p.metric = ${lit(primary.key)} AND p.status = 'eligible'
        AND EXISTS (SELECT 1 FROM ws_stage_durations o WHERE o._row = p._row AND o.status LIKE 'negative_duration:%');
  `);

  // Row summary against the primary measure.
  const [sum] = await db.rows(`
    WITH s AS (
      SELECT r._row, r.row_exclusion, p.status AS pstatus,
        EXISTS (SELECT 1 FROM ws_quality_flags q WHERE q._row = r._row AND (q.action = 'flagged' OR (q.action = 'excluded' AND q.scope = 'measure'))) AS has_issue
      FROM ws_rows r JOIN ws_stage_durations p ON p._row = r._row AND p.metric = ${lit(primary.key)}
    )
    SELECT count(*) AS total,
      count(*) FILTER (WHERE row_exclusion IS NULL) AS population,
      count(*) FILTER (WHERE row_exclusion IS NOT NULL OR pstatus <> 'eligible') AS excluded,
      count(*) FILTER (WHERE row_exclusion IS NULL AND pstatus = 'eligible' AND has_issue) AS flagged,
      count(*) FILTER (WHERE row_exclusion IS NULL AND pstatus = 'eligible' AND NOT has_issue) AS ready
    FROM s`);
  const reasonRows = await db.rows(`SELECT reason, action, scope, metric, count(DISTINCT _row) AS n FROM ws_quality_flags GROUP BY ALL ORDER BY n DESC, reason`);
  const reasons: ReasonCount[] = reasonRows.map((r) => ({
    code: String(r.reason),
    label: reasonLabel(String(r.reason), m.workflow, metricDefs),
    action: r.action as ReasonCount["action"],
    scope: r.scope as ReasonCount["scope"],
    metric: r.metric === null ? null : String(r.metric),
    rows: Number(r.n),
  }));
  const rowExclusions: Record<string, number> = {};
  for (const r of reasons.filter((x) => x.scope === "row" && x.action === "excluded")) rowExclusions[r.code] = r.rows;
  const quality: QualitySummary = {
    sourceRows: Number(sum.total),
    ready: Number(sum.ready),
    flagged: Number(sum.flagged),
    excluded: Number(sum.excluded),
    population: Number(sum.population),
    reasons,
    rowExclusions,
  };

  // Analysis input: eligible durations with dimensions and time-of-day / calendar parts.
  const calendar = m.calendar === "yes";
  const dimCols = dimRoles.map((r) => `w.d_${r.key}`).join(", ");
  await db.run(`
    CREATE OR REPLACE TABLE ws_turnaround_times AS
    SELECT d._row, d.metric, d.minutes, d.start_time${dimCols ? `, ${dimCols}` : ""},
      CAST(hour(d.start_time) AS INTEGER) AS d_hour_of_day,
      CAST(isodow(d.start_time) AS INTEGER) AS d_day_of_week,
      strftime(date_trunc('week', d.start_time), '%Y-%m-%d') AS d_week,
      strftime(date_trunc('month', d.start_time), '%Y-%m') AS d_month
    FROM ws_stage_durations d JOIN ws_workflows w USING (_row) WHERE d.status = 'eligible';
  `);

  // Per-metric eligibility and exclusions.
  const per = await db.rows(`
    SELECT d.metric, count(*) FILTER (WHERE rs.row_exclusion IS NULL) AS population, count(*) FILTER (WHERE d.status = 'eligible') AS eligible,
      (SELECT count(DISTINCT q._row) FROM ws_quality_flags q WHERE q.metric = d.metric AND q.action = 'flagged') AS flagged
    FROM ws_stage_durations d JOIN ws_rows rs USING (_row) GROUP BY d.metric`);
  const dims = dimRoles.map((r) => r.key);
  const metrics: WorkspaceMetric[] = metricDefs.map((d) => {
    const p = per.find((x) => x.metric === d.key)!;
    const exclusions = reasons
      .filter((r) => r.metric === d.key && r.action !== "flagged")
      .map((r) => ({ code: r.code, label: r.label, rows: r.rows }));
    const s = roleOf(m.workflow, d.start)!;
    const e = roleOf(m.workflow, d.end)!;
    const target = m.targets[d.key];
    const limitations = [
      `Measured only where both ${s.label.toLowerCase()} and ${e.label.toLowerCase()} timestamps are recorded and readable, and the end is not before the start.`,
      "Computed from your uploaded file as mapped by you; timestamp meanings are your confirmed mapping.",
      "Observed differences between groups are associations, not causes.",
    ];
    if (s.conditional || e.conditional) limitations.push(`Only ${wf.unitPlural} with a ${(s.conditional ? s : e).label.toLowerCase()} timestamp are measured; the others are not applicable.`);
    if (!calendar) limitations.push("Calendar trends are off: the dates were not confirmed as real operational dates.");
    return {
      ...d,
      workflow: m.workflow,
      startLabel: s.label,
      endLabel: e.label,
      unit: "minutes",
      population: Number(p.population),
      eligible: Number(p.eligible),
      flagged: Number(p.flagged),
      exclusions,
      eligibleLabel: `${wf.unitPlural} with readable ${s.label.toLowerCase()} and ${e.label.toLowerCase()} timestamps in order`,
      allowedDimensions: [...dims, "hour_of_day", ...(calendar ? ["day_of_week", "week", "month"] : [])],
      limitations,
      target: typeof target === "number" && target > 0 ? target : null,
      targetLabel: typeof target === "number" && target > 0 ? "User-provided target" : null,
    };
  });

  // Dimension catalogue (mapped categories, plus time-of-day and confirmed calendar parts).
  const dimensions: WorkspaceDimension[] = [];
  for (const r of dimRoles) {
    const vals = await db.rows(
      `SELECT coalesce(w.d_${r.key}, '${NONE}') AS v, count(*) AS n FROM ws_workflows w JOIN ws_rows rs USING (_row) WHERE rs.row_exclusion IS NULL GROUP BY v ORDER BY n DESC, v`,
    );
    dimensions.push({
      key: r.key,
      label: r.label,
      derived: false,
      calendar: false,
      values: vals.map((v) => ({ value: String(v.v), label: v.v === NONE ? NOT_RECORDED : String(v.v), n: Number(v.n) })),
    });
  }
  dimensions.push({ key: "hour_of_day", label: "Hour of day (start)", derived: true, calendar: false, values: [] });
  if (calendar) {
    dimensions.push({ key: "day_of_week", label: "Day of week (start)", derived: true, calendar: true, values: [] });
    dimensions.push({ key: "week", label: "Week (start)", derived: true, calendar: true, values: [] });
    dimensions.push({ key: "month", label: "Month (start)", derived: true, calendar: true, values: [] });
  }

  const stages = await stageContribution(db, metricDefs);
  const primaryMetric = metrics.find((x) => x.primary)!;
  return { workflow: m.workflow, metrics, primary: primaryMetric, dimensions, quality, stages, calendar };
}

/** Time-weighted stage shares over complete paths (every consecutive stage eligible). */
export async function stageContribution(db: SqlEngine, metricDefs: MetricDef[], filter?: { dimension: string; value: string } | null): Promise<StageContribution | null> {
  const path = metricDefs.filter((d) => d.inPath);
  if (path.length < 2) return null;
  const keys = path.map((d) => lit(d.key)).join(", ");
  const where = filter ? ` AND ${dimExpr(filter.dimension)} = ?` : "";
  const params = filter ? [filter.value] : [];
  const rows = await db.rows(
    `WITH complete AS (
       SELECT _row FROM ws_turnaround_times WHERE metric IN (${keys})${where} GROUP BY _row HAVING count(*) = ${path.length}
     )
     SELECT t.metric, count(*) AS n, sum(t.minutes) AS total, avg(t.minutes) AS mean, quantile_cont(t.minutes, 0.5) AS median
     FROM ws_turnaround_times t JOIN complete USING (_row) WHERE t.metric IN (${keys}) GROUP BY t.metric`,
    params,
  );
  const n = rows.length ? Number(rows[0].n) : 0;
  if (!n) return { completePaths: 0, totalMeanMinutes: 0, stages: [] };
  const grand = rows.reduce((k, r) => k + Number(r.total), 0);
  const stages: StageRow[] = path.map((d) => {
    const r = rows.find((x) => x.metric === d.key)!;
    return { metric: d.key, label: d.label, share: grand > 0 ? Number(r.total) / grand : 0, meanMinutes: Number(r.mean), medianMinutes: Number(r.median) };
  });
  return { completePaths: n, totalMeanMinutes: stages.reduce((k, s) => k + s.meanMinutes, 0), stages };
}

/** SQL expression of a dimension in ws_turnaround_times (NONE for blank categories). */
export function dimExpr(dimension: string): string {
  if (!/^[a-z_]+$/.test(dimension)) throw new Error("Invalid dimension key");
  if (["hour_of_day", "day_of_week"].includes(dimension)) return `CAST(d_${dimension} AS VARCHAR)`;
  if (["week", "month"].includes(dimension)) return `d_${dimension}`;
  return `coalesce(d_${dimension}, '${NONE}')`;
}
