// Workbook -> header + CSV text conversion (SheetJS Community Edition). Used by the XLSX worker;
// pure, so tests run it directly. Date cells become ISO text from their serial number (no
// time-zone conversion); formulas contribute their cached values; blank rows are skipped.
import * as XLSX from "xlsx";

export interface SheetSummary {
  name: string;
  rows: number;
  columns: number;
}

export class SheetError extends Error {
  constructor(
    message: string,
    readonly code: "corrupt" | "protected" | "empty" | "too_large" | "missing",
  ) {
    super(message);
    this.name = "SheetError";
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

function iso(serial: number): string {
  const d = XLSX.SSF.parse_date_code(serial);
  if (!d) return String(serial);
  const date = `${d.y}-${pad(d.m)}-${pad(d.d)}`;
  return d.H || d.M || d.S ? `${date} ${pad(d.H)}:${pad(d.M)}:${pad(Math.floor(d.S))}` : date;
}

export function cellText(c: XLSX.CellObject | undefined): string {
  if (!c || c.v === undefined || c.v === null) return "";
  switch (c.t) {
    case "n":
      return c.z && XLSX.SSF.is_date(String(c.z)) ? iso(c.v as number) : String(c.v);
    case "d":
      return (c.v as Date).toISOString().replace("T", " ").slice(0, 19);
    case "b":
      return c.v ? "TRUE" : "FALSE";
    case "e":
    case "z":
      return "";
    default:
      return String(c.v);
  }
}

function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function sheetSize(ws: XLSX.WorkSheet): { rows: number; columns: number } {
  if (!ws["!ref"]) return { rows: 0, columns: 0 };
  const r = XLSX.utils.decode_range(ws["!ref"]);
  return { rows: r.e.r - r.s.r + 1, columns: r.e.c - r.s.c + 1 };
}

export function openWorkbook(bytes: Uint8Array): { book: XLSX.WorkBook; sheets: SheetSummary[] } {
  let book: XLSX.WorkBook;
  try {
    book = XLSX.read(bytes, { type: "array", dense: true, cellNF: true, cellDates: false, cellHTML: false, cellFormula: false });
  } catch (e) {
    const text = e instanceof Error ? e.message : "";
    if (/password|encrypt/i.test(text)) throw new SheetError("The workbook is password-protected. Remove the password and try again.", "protected");
    throw new SheetError("The workbook could not be read. It may be damaged or not a real .xlsx file.", "corrupt");
  }
  const sheets = book.SheetNames.map((name) => ({ name, ...sheetSize(book.Sheets[name]) }));
  if (!sheets.length) throw new SheetError("The workbook contains no worksheets.", "empty");
  return { book, sheets };
}

export function sheetToCsv(book: XLSX.WorkBook, name: string, maxRows: number): { header: string[]; csv: string; rows: number } {
  const ws = book.Sheets[name];
  if (!ws) throw new SheetError("That worksheet is not available.", "missing");
  const { rows, columns } = sheetSize(ws);
  if (rows < 2 || columns < 1) throw new SheetError(`The worksheet “${name}” has no data rows under a header row.`, "empty");
  if (rows - 1 > maxRows) throw new SheetError(`The worksheet has ${(rows - 1).toLocaleString("en-US")} rows; the workspace supports up to ${maxRows.toLocaleString("en-US")}.`, "too_large");
  const range = XLSX.utils.decode_range(ws["!ref"]!);
  const data = (ws as unknown as { "!data"?: XLSX.CellObject[][] })["!data"] ?? [];
  const header: string[] = [];
  for (let c = range.s.c; c <= range.e.c; c++) header.push(cellText(data[range.s.r]?.[c]).trim());
  const lines: string[] = [];
  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const row = data[r];
    const values: string[] = [];
    let any = false;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const v = cellText(row?.[c]);
      if (v !== "") any = true;
      values.push(csvField(v));
    }
    if (any) lines.push(values.join(","));
  }
  if (!lines.length) throw new SheetError(`The worksheet “${name}” has no data rows under a header row.`, "empty");
  return { header, csv: lines.join("\n") + "\n", rows: lines.length };
}
