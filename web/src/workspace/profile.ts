// Column profiling for the Healthcare Data Workspace. Profiling SQL is generated from fixed
// templates over internal column names (c0, c1, ...); user column names never enter SQL text.
// classifyColumn() turns the raw counts into a detected type: a description of the data, not
// a semantic mapping.
import type { SqlEngine, SqlRow } from "./db";
import { SENSITIVE_NAME_PATTERNS, normalizeName } from "./semantics";

export interface TimestampFormat {
  key: string;
  label: string;
  /** strptime formats tried in order (null: ISO cast). */
  patterns: string[] | null;
}

export const TS_FORMATS: TimestampFormat[] = [
  { key: "iso", label: "YYYY-MM-DD hh:mm (ISO)", patterns: null },
  { key: "ymd_slash", label: "YYYY/MM/DD hh:mm", patterns: ["%Y/%m/%d %H:%M:%S", "%Y/%m/%d %H:%M", "%Y/%m/%d"] },
  { key: "mdy", label: "MM/DD/YYYY hh:mm (month first)", patterns: ["%m/%d/%Y %H:%M:%S", "%m/%d/%Y %H:%M", "%m/%d/%Y %I:%M:%S %p", "%m/%d/%Y %I:%M %p", "%m/%d/%Y"] },
  { key: "dmy", label: "DD/MM/YYYY hh:mm (day first)", patterns: ["%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M", "%d/%m/%Y"] },
  { key: "mdy_dash", label: "MM-DD-YYYY hh:mm (month first)", patterns: ["%m-%d-%Y %H:%M:%S", "%m-%d-%Y %H:%M", "%m-%d-%Y"] },
  { key: "dmy_dash", label: "DD-MM-YYYY hh:mm (day first)", patterns: ["%d-%m-%Y %H:%M:%S", "%d-%m-%Y %H:%M", "%d-%m-%Y"] },
  { key: "dmy_dot", label: "DD.MM.YYYY hh:mm", patterns: ["%d.%m.%Y %H:%M:%S", "%d.%m.%Y %H:%M", "%d.%m.%Y"] },
];

/** Month-first and day-first formats that read the same text differently. */
export const DATE_ORDER_PAIRS: [string, string][] = [
  ["mdy", "dmy"],
  ["mdy_dash", "dmy_dash"],
];

const sqlString = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** SQL expression parsing column `col` with a format key (TIMESTAMP or NULL). */
export function parseExpr(col: string, format: string): string {
  const f = TS_FORMATS.find((x) => x.key === format);
  if (!f || !f.patterns) return `TRY_CAST(${col} AS TIMESTAMP)`;
  return `try_strptime(${col}, [${f.patterns.map(sqlString).join(", ")}])`;
}

export type DetectedType = "empty" | "timestamp" | "date" | "numeric" | "categorical" | "identifier" | "text";

export interface TimestampStats {
  format: string | null;
  ok: number;
  formats: Record<string, number>;
  /** Month-first and day-first both read every value: the user must say which. */
  dateOrderAmbiguous: string[] | null;
  withTime: number;
  min: number | null;
  max: number | null;
}

export interface ColumnProfile {
  index: number;
  name: string;
  sql: string;
  rows: number;
  nonNull: number;
  nullPct: number;
  distinct: number;
  samples: string[];
  type: DetectedType;
  numeric: { ok: number; min: number | null; max: number | null };
  timestamp: TimestampStats | null;
  /** Why this column looks like personal information (null when it does not). */
  sensitive: string | null;
  maxLength: number;
}

export interface DatasetProfile {
  rows: number;
  columns: ColumnProfile[];
  duplicateRows: number;
  missingCells: number;
  /** First rows, raw text; the UI masks identifiers and sensitive columns before showing them. */
  preview: (string | null)[][];
}

export interface RawColumnStats {
  rows: number;
  nonNull: number;
  distinct: number;
  numOk: number;
  numMin: number | null;
  numMax: number | null;
  dateLike: number;
  maxLength: number;
  emails: number;
  ssns: number;
  phones: number;
  formats: Record<string, number>;
  withTime: number;
  tsMin: number | null;
  tsMax: number | null;
}

const EMAIL = "^[^@\\s]+@[^@\\s]+\\.[A-Za-z]{2,}$";
const SSN = "^\\d{3}-\\d{2}-\\d{4}$";
const PHONE = "^(\\+\\d[\\d .-]{8,}|\\(?\\d{3}\\)?[ .-]\\d{3}[ .-]\\d{4})$";
/** Values per column on which every candidate timestamp format is tried. */
const FORMAT_SAMPLE = 5000;

const DATE_LIKE = "^\\d{1,4}[-/.]\\d{1,2}[-/.]\\d{1,4}";

export function sensitiveByName(name: string): string | null {
  const n = normalizeName(name);
  for (const { pattern, label } of SENSITIVE_NAME_PATTERNS) if (pattern.test(n)) return label;
  return null;
}

export function bestFormat(formats: Record<string, number>, nonNull: number): { format: string | null; ok: number; ambiguous: string[] | null } {
  let format: string | null = null;
  let ok = 0;
  for (const f of TS_FORMATS) {
    const k = formats[f.key] ?? 0;
    if (k > ok) {
      ok = k;
      format = f.key;
    }
  }
  if (!format || ok === 0) return { format: null, ok: 0, ambiguous: null };
  for (const [a, b] of DATE_ORDER_PAIRS) {
    if ((formats[a] ?? 0) === ok && (formats[b] ?? 0) === ok && nonNull > 0) return { format: null, ok, ambiguous: [a, b] };
  }
  return { format, ok, ambiguous: null };
}

/** Detected type from raw counts. Thresholds are documented in docs/workspace.md. */
export function classifyColumn(name: string, s: RawColumnStats): Omit<ColumnProfile, "index" | "sql" | "samples"> {
  const nullPct = s.rows ? (s.rows - s.nonNull) / s.rows : 1;
  const best = bestFormat(s.formats, s.nonNull);
  const tsShare = s.nonNull ? best.ok / s.nonNull : 0;
  const timestamp: TimestampStats | null =
    best.ok > 0
      ? { format: best.format, ok: best.ok, formats: s.formats, dateOrderAmbiguous: best.ambiguous, withTime: s.withTime, min: s.tsMin, max: s.tsMax }
      : null;
  let sensitive = sensitiveByName(name);
  if (!sensitive && s.nonNull > 0) {
    if (s.emails / s.nonNull >= 0.5) sensitive = "email address (values)";
    else if (s.ssns / s.nonNull >= 0.5) sensitive = "government identifier (values)";
    else if (s.phones / s.nonNull >= 0.5) sensitive = "phone number (values)";
  }
  let type: DetectedType;
  const n = normalizeName(name);
  const idName = /\b(id|identifier|number|no|num|key|code|accession|barcode|csn)\b/.test(n) || /id$/.test(n.replace(/\s/g, ""));
  if (s.nonNull === 0) type = "empty";
  else if (tsShare >= 0.8) type = s.withTime > 0 ? "timestamp" : "date";
  else if (idName && s.distinct >= 0.5 * s.nonNull && s.distinct > 20) type = "identifier";
  else if (s.numOk / s.nonNull >= 0.95) type = idName && s.distinct >= 0.9 * s.nonNull ? "identifier" : s.distinct <= 12 ? "categorical" : "numeric";
  else if (s.distinct <= Math.max(12, Math.min(200, 0.2 * s.nonNull))) type = "categorical";
  else if (s.distinct >= 0.9 * s.nonNull && s.maxLength <= 64) type = "identifier";
  else type = "text";
  return {
    name,
    rows: s.rows,
    nonNull: s.nonNull,
    nullPct,
    distinct: s.distinct,
    type,
    numeric: { ok: s.numOk, min: s.numMin, max: s.numMax },
    timestamp,
    sensitive,
    maxLength: s.maxLength,
  };
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const int = (v: unknown): number => (typeof v === "number" ? v : 0);

/** Profile every column of ws_source (internal names c0..cN). */
export async function profileSource(db: SqlEngine, names: string[]): Promise<DatasetProfile> {
  const cols = names.map((_, i) => `c${i}`);
  const BATCH = 24;
  const raw: RawColumnStats[] = [];
  let rows = 0;
  for (let start = 0; start < cols.length; start += BATCH) {
    const part = cols.slice(start, start + BATCH);
    const select = part
      .map(
        (c, j) =>
          `count(${c}) AS nn${j}, count(DISTINCT ${c}) AS d${j}, count(TRY_CAST(${c} AS DOUBLE)) AS no${j}, ` +
          `min(TRY_CAST(${c} AS DOUBLE)) AS nmin${j}, max(TRY_CAST(${c} AS DOUBLE)) AS nmax${j}, ` +
          `count(*) FILTER (WHERE regexp_matches(${c}, '${DATE_LIKE}')) AS dl${j}, coalesce(max(length(${c})), 0) AS ml${j}, ` +
          `count(*) FILTER (WHERE regexp_matches(${c}, '${EMAIL}')) AS em${j}, count(*) FILTER (WHERE regexp_matches(${c}, '${SSN}')) AS ss${j}, ` +
          `count(*) FILTER (WHERE regexp_matches(${c}, '${PHONE}')) AS ph${j}`,
      )
      .join(", ");
    const [r] = await db.rows(`SELECT count(*) AS n, ${select} FROM ws_source`);
    rows = int(r.n);
    part.forEach((_, j) => {
      raw.push({
        rows,
        nonNull: int(r[`nn${j}`]),
        distinct: int(r[`d${j}`]),
        numOk: int(r[`no${j}`]),
        numMin: num(r[`nmin${j}`]),
        numMax: num(r[`nmax${j}`]),
        dateLike: int(r[`dl${j}`]),
        maxLength: int(r[`ml${j}`]),
        emails: int(r[`em${j}`]),
        ssns: int(r[`ss${j}`]),
        phones: int(r[`ph${j}`]),
        formats: {},
        withTime: 0,
        tsMin: null,
        tsMax: null,
      });
    });
  }
  // Timestamp formats only for columns whose values look like dates. Every candidate format is
  // tried on a reproducible sample (failed parses are slow); the chosen format, and both date
  // orders when the sample cannot tell them apart, are then counted on the whole column.
  const dateCols = raw.map((s, i) => ({ s, i })).filter(({ s }) => s.nonNull > 0 && s.dateLike / s.nonNull >= 0.5);
  for (const { s, i } of dateCols) {
    const c = cols[i];
    const sel = TS_FORMATS.map((f) => `count(${parseExpr(c, f.key)}) AS f_${f.key}`).join(", ");
    const [r] = await db.rows(`SELECT count(*) AS n, ${sel} FROM (SELECT ${c} FROM ws_source WHERE ${c} IS NOT NULL USING SAMPLE reservoir(${FORMAT_SAMPLE} ROWS) REPEATABLE (42))`);
    const sampled: Record<string, number> = {};
    for (const f of TS_FORMATS) sampled[f.key] = int(r[`f_${f.key}`]);
    const guess = bestFormat(sampled, int(r.n));
    const full = guess.ambiguous ?? (guess.format ? [guess.format] : []);
    s.formats = { ...sampled };
    for (const key of full) {
      const e = parseExpr(c, key);
      const [t] = await db.rows(
        `SELECT count(t) AS ok, count(*) FILTER (WHERE t IS NOT NULL AND CAST(t AS TIME) <> TIME '00:00:00') AS wt, epoch_ms(min(t)) AS mn, epoch_ms(max(t)) AS mx FROM (SELECT ${e} AS t FROM ws_source)`,
      );
      s.formats[key] = int(t.ok);
      if (key === full[0] || int(t.ok) > (s.formats[full[0]] ?? 0)) {
        s.withTime = int(t.wt);
        s.tsMin = num(t.mn);
        s.tsMax = num(t.mx);
      }
    }
  }
  // Up to three sample values per column.
  const samples: string[][] = cols.map(() => []);
  for (let start = 0; start < cols.length; start += BATCH) {
    const part = cols.slice(start, start + BATCH);
    const sql = part
      .map((c, j) => `SELECT ${start + j} AS k, v FROM (SELECT DISTINCT ${c} AS v FROM ws_source WHERE ${c} IS NOT NULL ORDER BY v LIMIT 3)`)
      .join(" UNION ALL ");
    for (const r of await db.rows(sql)) samples[int(r.k)].push(String(r.v));
  }
  const [dup] = await db.rows(`SELECT (SELECT count(*) FROM ws_source) - (SELECT count(*) FROM (SELECT DISTINCT ${cols.join(", ")} FROM ws_source)) AS d`);
  const previewRows: SqlRow[] = await db.rows(`SELECT ${cols.join(", ")} FROM ws_source ORDER BY _row LIMIT 8`);
  const columns: ColumnProfile[] = names.map((name, i) => ({ index: i, sql: cols[i], samples: samples[i], ...classifyColumn(name, raw[i]) }));
  return {
    rows,
    columns,
    duplicateRows: int(dup.d),
    missingCells: columns.reduce((k, c) => k + (c.rows - c.nonNull), 0),
    preview: previewRows.map((r) => cols.map((c) => (r[c] === null ? null : String(r[c])))),
  };
}
