/// <reference lib="webworker" />
// Spreadsheet reader worker for the Healthcare Data Workspace: SheetJS runs here so a large
// workbook does not freeze the page. The workbook stays in this worker's memory until the
// workspace is cleared (the worker is terminated). Nothing is sent anywhere but the page.
import type { WorkBook } from "xlsx";
import type { SheetSummary } from "./xlsx-convert";
import { SheetError, openWorkbook, sheetToCsv } from "./xlsx-convert";

export type XlsxRequest = { kind: "open"; bytes: ArrayBuffer } | { kind: "sheet"; name: string; maxRows: number };

export type XlsxResponse =
  | { kind: "sheets"; sheets: SheetSummary[] }
  | { kind: "sheet"; header: string[]; csv: string; rows: number }
  | { kind: "error"; code: string; message: string };

let book: WorkBook | null = null;

const reply = (msg: XlsxResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);

self.onmessage = (ev: MessageEvent<XlsxRequest>) => {
  const req = ev.data;
  try {
    if (req.kind === "open") {
      book = null;
      const opened = openWorkbook(new Uint8Array(req.bytes));
      book = opened.book;
      reply({ kind: "sheets", sheets: opened.sheets });
    } else if (req.kind === "sheet") {
      if (!book) throw new SheetError("No workbook is open.", "missing");
      reply({ kind: "sheet", ...sheetToCsv(book, req.name, req.maxRows) });
    }
  } catch (e) {
    if (e instanceof SheetError) reply({ kind: "error", code: e.code, message: e.message });
    else reply({ kind: "error", code: "corrupt", message: "The worksheet could not be read." });
  }
};
