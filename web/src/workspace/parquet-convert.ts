// Parquet -> header + CSV text conversion (hyparquet, pure JavaScript). DuckDB-Wasm's Parquet
// support is an extension it would download from the internet; the workspace never fetches
// extensions (ADR-011), so Parquet is decoded here, like XLSX, and then loaded by the one CSV
// loader. Timestamps become ISO text in UTC wall-clock time (no time-zone conversion).
import type { FileMetaData, SchemaElement } from "hyparquet";
import { parquetMetadata, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";

export class ParquetError extends Error {
  constructor(
    message: string,
    readonly code: "corrupt" | "nested" | "too_large" | "empty",
  ) {
    super(message);
    this.name = "ParquetError";
  }
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

function dateText(d: Date, dateOnly: boolean): string {
  if (Number.isNaN(d.getTime())) return "";
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  if (dateOnly) return date;
  const ms = d.getUTCMilliseconds();
  return `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${ms ? `.${pad(ms, 3)}` : ""}`;
}

/** Text of one cell, as DuckDB would cast it to VARCHAR for the common flat types. */
export function cellText(v: unknown, dateOnly: boolean): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return dateText(v, dateOnly);
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "string") return v;
  if (v instanceof Uint8Array) return "";
  return String(v);
}

function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function topLevel(meta: FileMetaData): { columns: SchemaElement[]; nested: string[] } {
  const [root, ...rest] = meta.schema;
  const columns: SchemaElement[] = [];
  const nested: string[] = [];
  let i = 0;
  for (let c = 0; c < (root.num_children ?? 0); c++) {
    const el = rest[i];
    if (!el) break;
    if ((el.num_children ?? 0) > 0 || el.repetition_type === "REPEATED") nested.push(el.name);
    columns.push(el);
    // Skip this column's descendants.
    let skip = el.num_children ?? 0;
    i++;
    while (skip > 0) {
      skip += (rest[i]?.num_children ?? 0) - 1;
      i++;
    }
  }
  return { columns, nested };
}

export async function parquetToCsv(bytes: Uint8Array, maxRows: number): Promise<{ header: string[]; csv: string; rows: number }> {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  let meta: FileMetaData;
  try {
    meta = parquetMetadata(buffer);
  } catch {
    throw new ParquetError("The Parquet file could not be read. It may be damaged.", "corrupt");
  }
  const { columns, nested } = topLevel(meta);
  if (nested.length) throw new ParquetError(`Nested columns are not supported (${nested.slice(0, 3).map((n) => `“${n}”`).join(", ")}). Flatten them to one value per cell.`, "nested");
  const total = Number(meta.num_rows);
  if (total > maxRows) throw new ParquetError(`The file has ${total.toLocaleString("en-US")} rows; the workspace supports up to ${maxRows.toLocaleString("en-US")}.`, "too_large");
  if (!columns.length || total === 0) throw new ParquetError("The Parquet file has no data rows.", "empty");
  const header = columns.map((c) => c.name);
  const dateOnly = columns.map((c) => c.logical_type?.type === "DATE" || c.converted_type === "DATE");
  let rows: Record<string, unknown>[];
  try {
    rows = await parquetReadObjects({ file: buffer, metadata: meta, compressors, columns: header });
  } catch {
    throw new ParquetError("The Parquet file could not be read. It may be damaged or use an unsupported encoding.", "corrupt");
  }
  const lines: string[] = [];
  for (const r of rows) {
    let any = false;
    const values = header.map((h, i) => {
      const t = cellText(r[h], dateOnly[i]);
      if (t !== "") any = true;
      return csvField(t);
    });
    if (any) lines.push(values.join(","));
  }
  if (!lines.length) throw new ParquetError("The Parquet file has no data rows.", "empty");
  return { header, csv: lines.join("\n") + "\n", rows: lines.length };
}
