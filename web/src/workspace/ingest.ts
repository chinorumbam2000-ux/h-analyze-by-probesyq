// File validation and loading for the Healthcare Data Workspace. The file is read from the
// user's device with the File API and copied into the local DuckDB-Wasm worker; nothing is
// sent over the network. Errors are explained without echoing row contents.
import type { SqlEngine } from "./db";
import { ParquetError, parquetToCsv } from "./parquet-convert";
import type { ParquetResponse } from "./parquet.worker";
import type { XlsxRequest, XlsxResponse } from "./xlsx.worker";

export type FileKind = "csv" | "xlsx" | "parquet";

/** Tested capacity (docs/workspace.md#performance). Larger files are refused with guidance. */
export const LIMITS = {
  bytes: { csv: 150 * 1024 * 1024, parquet: 150 * 1024 * 1024, xlsx: 25 * 1024 * 1024 } as Record<FileKind, number>,
  maxRows: 1_000_000,
  maxColumns: 200,
  minColumns: 2,
  recommendedRows: 250_000,
};

export class IngestError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "IngestError";
  }
}

export interface SheetInfo {
  name: string;
  rows: number;
  columns: number;
}

export interface LoadedSource {
  kind: FileKind;
  names: string[];
  rows: number;
  sheet: string | null;
}

export function mb(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** File type from the name and the first bytes (an .xlsx is a zip; Parquet starts with PAR1). */
export function detectKind(name: string, head: Uint8Array): FileKind {
  const lower = name.toLowerCase();
  const zip = head[0] === 0x50 && head[1] === 0x4b;
  const par = head[0] === 0x50 && head[1] === 0x41 && head[2] === 0x52 && head[3] === 0x31;
  if (lower.endsWith(".xls") || lower.endsWith(".xlsb") || lower.endsWith(".ods") || lower.endsWith(".numbers")) {
    throw new IngestError("This spreadsheet format is not supported. Save the sheet as .xlsx or .csv and try again.", "unsupported_type");
  }
  if (lower.endsWith(".xlsx") || lower.endsWith(".xlsm")) {
    if (!zip) throw new IngestError("The file is named .xlsx but is not an Excel workbook. Save it again from your spreadsheet application.", "corrupt");
    return "xlsx";
  }
  if (lower.endsWith(".parquet")) {
    if (!par) throw new IngestError("The file is named .parquet but is not a Parquet file.", "corrupt");
    return "parquet";
  }
  if (lower.endsWith(".csv") || lower.endsWith(".txt") || lower.endsWith(".tsv")) {
    if (zip || par || head.slice(0, 4096).includes(0)) throw new IngestError("The file is named as text but contains binary data. Export it as CSV (UTF-8) and try again.", "corrupt");
    return "csv";
  }
  throw new IngestError("Unsupported file type. Choose a CSV, XLSX or Parquet file.", "unsupported_type");
}

export function validateSize(kind: FileKind, bytes: number): void {
  if (bytes === 0) throw new IngestError("The file is empty.", "empty");
  const limit = LIMITS.bytes[kind];
  if (bytes > limit) {
    throw new IngestError(
      `The file is ${mb(bytes)}; the tested maximum for ${kind.toUpperCase()} files is ${mb(limit)}. Filter the extract to the period or service you want to analyze, or save it as ${kind === "xlsx" ? "CSV" : "Parquet"}.`,
      "too_large",
    );
  }
}

/** Header names: present, unique (case-insensitive) and within the column limits. */
export function validateHeader(names: string[]): void {
  if (names.length < LIMITS.minColumns) throw new IngestError("The file has fewer than two columns. A workflow analysis needs at least an identifier and two timestamps.", "too_few_columns");
  if (names.length > LIMITS.maxColumns) throw new IngestError(`The file has ${names.length} columns; the workspace supports up to ${LIMITS.maxColumns}. Remove columns you do not need.`, "too_many_columns");
  const blank = names.map((n, i) => (n.trim() ? null : i + 1)).filter((x): x is number => x !== null);
  if (blank.length) throw new IngestError(`Column${blank.length > 1 ? "s" : ""} ${blank.slice(0, 5).join(", ")} ha${blank.length > 1 ? "ve" : "s"} no header name. The first row must name every column.`, "blank_header");
  const seen = new Map<string, string>();
  const dups = new Set<string>();
  for (const n of names) {
    const k = n.trim().toLowerCase();
    if (seen.has(k)) dups.add(n.trim());
    seen.set(k, n);
  }
  if (dups.size) throw new IngestError(`Duplicate column names: ${[...dups].slice(0, 5).map((d) => `“${d}”`).join(", ")}. Give every column a unique name.`, "duplicate_columns");
}

export function validateRows(rows: number): void {
  if (rows === 0) throw new IngestError("The file has a header row but no data rows.", "empty");
  if (rows > LIMITS.maxRows) {
    throw new IngestError(`The file has ${rows.toLocaleString("en-US")} rows; the workspace supports up to ${LIMITS.maxRows.toLocaleString("en-US")} in the browser. Filter the extract and try again.`, "too_many_rows");
  }
}

/** Plain-language reason for a CSV read failure, without the offending line's contents. */
export function csvErrorMessage(raw: string): IngestError {
  const line = raw.match(/line[:\s]+(\d+)/i)?.[1];
  const at = line ? ` (near line ${Number(line).toLocaleString("en-US")})` : "";
  if (/unicode|utf-?8|encoding/i.test(raw)) return new IngestError("The file is not valid UTF-8 text. Save it as “CSV UTF-8” and try again.", "encoding");
  if (/memory|allocat/i.test(raw)) return new IngestError("The browser ran out of memory while reading the file. Try a smaller extract.", "out_of_memory");
  if (/column|field|quote|delimiter|dialect|sniff/i.test(raw)) {
    return new IngestError(`The CSV is malformed${at}: some rows do not have the same number of fields as the header, or quotes are not closed. Check the delimiter and quoting, then try again.`, "malformed");
  }
  return new IngestError(`The file could not be read as CSV${at}.`, "malformed");
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function buildSource(db: SqlEngine, names: string[]): Promise<number> {
  const cols = names.map((_, i) => `NULLIF(trim(CAST(c${i} AS VARCHAR)), '') AS c${i}`).join(", ");
  await db.run(`CREATE OR REPLACE TABLE ws_source AS SELECT CAST(row_number() OVER () AS INTEGER) AS _row, ${cols} FROM ws_raw; DROP TABLE ws_raw;`);
  const [r] = await db.rows("SELECT count(*) AS n FROM ws_source");
  return Number(r.n);
}

async function loadCsv(db: SqlEngine, file: string, header: string[] | null): Promise<string[]> {
  let names = header;
  try {
    if (!names) {
      const first = await db.rows(`SELECT * FROM read_csv(${lit(file)}, header = false, all_varchar = true, sample_size = 20480) LIMIT 1`);
      if (!first.length) throw new IngestError("The file is empty.", "empty");
      names = Object.values(first[0]).map((v) => (v === null ? "" : String(v).replace(/^\uFEFF/, "").trim()));
    }
    validateHeader(names);
    const list = `[${names.map((_, i) => lit(`c${i}`)).join(", ")}]`;
    const opts = header ? `header = false, delim = ',', quote = '"', escape = '"'` : `header = true, sample_size = 20480`;
    await db.run(`CREATE OR REPLACE TABLE ws_raw AS SELECT * FROM read_csv(${lit(file)}, ${opts}, all_varchar = true, names = ${list})`);
  } catch (e) {
    if (e instanceof IngestError) throw e;
    throw csvErrorMessage(e instanceof Error ? e.message : String(e));
  }
  return names;
}

/** XLSX reader worker (SheetJS). One per workspace; terminated when the workspace is cleared. */
export class SheetReader {
  private worker: Worker | null = null;

  private call(req: XlsxRequest, transfer: Transferable[] = []): Promise<XlsxResponse> {
    if (!this.worker) this.worker = new Worker(new URL("./xlsx.worker.ts", import.meta.url), { type: "module" });
    const w = this.worker;
    return new Promise((resolve, reject) => {
      w.onmessage = (e: MessageEvent<XlsxResponse>) => resolve(e.data);
      w.onerror = () => reject(new IngestError("The spreadsheet reader stopped unexpectedly (the workbook may be too large for this browser).", "worker"));
      w.postMessage(req, transfer);
    });
  }

  async open(bytes: ArrayBuffer): Promise<SheetInfo[]> {
    const res = await this.call({ kind: "open", bytes }, [bytes]);
    if (res.kind === "error") throw new IngestError(res.message, res.code);
    if (res.kind !== "sheets") throw new IngestError("Unexpected reader response.", "worker");
    return res.sheets;
  }

  async sheet(name: string): Promise<{ header: string[]; csv: string; rows: number }> {
    const res = await this.call({ kind: "sheet", name, maxRows: LIMITS.maxRows });
    if (res.kind === "error") throw new IngestError(res.message, res.code);
    if (res.kind !== "sheet") throw new IngestError("Unexpected reader response.", "worker");
    return res;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}

/** Parquet reader worker (hyparquet): decodes off the page's main thread, then terminates. */
export class ParquetReader {
  static convert(bytes: ArrayBuffer): Promise<{ header: string[]; csv: string; rows: number }> {
    const w = new Worker(new URL("./parquet.worker.ts", import.meta.url), { type: "module" });
    return new Promise<{ header: string[]; csv: string; rows: number }>((resolve, reject) => {
      w.onmessage = (e: MessageEvent<ParquetResponse>) => {
        const res = e.data;
        if (res.kind === "error") reject(new IngestError(res.message, res.code));
        else resolve(res);
      };
      w.onerror = () => reject(new IngestError("The Parquet reader stopped unexpectedly (the file may be too large for this browser).", "worker"));
      w.postMessage({ bytes, maxRows: LIMITS.maxRows }, [bytes]);
    }).finally(() => w.terminate());
  }
}

/** Load CSV or Parquet bytes, or one worksheet's converted rows, into ws_source. */
export async function loadIntoSource(
  db: SqlEngine,
  kind: FileKind,
  input: { bytes: Uint8Array } | { sheetCsv: string; header: string[]; sheet: string | null },
): Promise<LoadedSource> {
  await db.run("DROP TABLE IF EXISTS ws_source; DROP TABLE IF EXISTS ws_raw;");
  let names: string[];
  let sheet: string | null = null;
  const file = "ws_upload.csv";
  if ("bytes" in input && kind === "parquet") {
    // Decoded in this thread (tests, small files); the page uses ParquetReader (a worker).
    let t: { header: string[]; csv: string };
    try {
      t = await parquetToCsv(input.bytes, LIMITS.maxRows);
    } catch (e) {
      if (e instanceof ParquetError) throw new IngestError(e.message, e.code);
      throw e;
    }
    await db.registerFile(file, new TextEncoder().encode(t.csv));
    names = await loadCsv(db, file, t.header);
  } else if ("bytes" in input) {
    await db.registerFile(file, input.bytes);
    names = await loadCsv(db, file, null);
  } else {
    await db.registerFile(file, new TextEncoder().encode(input.sheetCsv));
    names = await loadCsv(db, file, input.header);
    sheet = input.sheet;
  }
  await db.dropFile(file);
  const rows = await buildSource(db, names);
  validateRows(rows);
  return { kind, names: names.map((n) => n.trim()), rows, sheet };
}
