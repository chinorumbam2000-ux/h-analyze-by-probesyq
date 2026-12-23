// @vitest-environment node
// Ingestion and profiling: CSV, XLSX (generated here; workbooks are never committed), Parquet,
// and the refusals: empty, malformed, unsupported, oversized, bad headers, corrupt workbooks.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { IngestError, LIMITS, csvErrorMessage, detectKind, loadIntoSource, validateHeader, validateSize } from "../../../src/workspace/ingest";
import { profileSource } from "../../../src/workspace/profile";
import { SheetError, openWorkbook, sheetToCsv } from "../../../src/workspace/xlsx-convert";
import { at, bytes, csv, profileText } from "./helpers";
import { NodeEngine } from "./nodeEngine";

let db: NodeEngine;
beforeAll(async () => {
  db = await NodeEngine.create();
});
afterAll(async () => {
  await db.dispose();
});

function workbook(sheets: Record<string, unknown[][]>): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

async function rejects(p: Promise<unknown>, code: string) {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(IngestError);
  expect((e as IngestError).code).toBe(code);
  return e as IngestError;
}

describe("file type detection and limits", () => {
  it("accepts CSV, XLSX and Parquet by name and content", () => {
    expect(detectKind("a.csv", bytes("x,y\n1,2"))).toBe("csv");
    expect(detectKind("a.XLSX", new Uint8Array([0x50, 0x4b, 3, 4]))).toBe("xlsx");
    expect(detectKind("a.parquet", bytes("PAR1...."))).toBe("parquet");
  });
  it("refuses unsupported and mislabelled files", () => {
    expect(() => detectKind("a.pdf", bytes("%PDF"))).toThrow(/Unsupported file type/);
    expect(() => detectKind("a.xls", bytes("x"))).toThrow(/not supported/);
    expect(() => detectKind("a.xlsx", bytes("not a zip"))).toThrow(/not an Excel workbook/);
    expect(() => detectKind("a.csv", new Uint8Array([0x50, 0x4b, 3, 4]))).toThrow(/binary/);
  });
  it("refuses files over the size limit with guidance", () => {
    expect(() => validateSize("xlsx", LIMITS.bytes.xlsx + 1)).toThrow(IngestError);
    expect(() => validateSize("csv", LIMITS.bytes.csv)).not.toThrow();
  });
  it("refuses blank, duplicate and too few header names", () => {
    expect(() => validateHeader(["id", ""])).toThrow(/no header name/);
    expect(() => validateHeader(["id", "ID"])).toThrow(/Duplicate column names/);
    expect(() => validateHeader(["only"])).toThrow(/fewer than two columns/);
  });
});

describe("CSV", () => {
  it("loads a valid CSV as text columns with a row number", async () => {
    const rows = Array.from({ length: 20 }, (_, i) => [`E${i + 1}`, at(i * 7), at(i * 7 + 90 + i)]);
    const text = csv(["encounter_id", "arrival_time", "departure_time"], rows);
    const { loaded, profile } = await profileText(db, text);
    expect(loaded.rows).toBe(20);
    expect(loaded.names).toEqual(["encounter_id", "arrival_time", "departure_time"]);
    expect(profile.columns.map((c) => c.type)).toEqual(["identifier", "timestamp", "timestamp"]);
    const [r] = await db.rows("SELECT _row, c0 FROM ws_source ORDER BY _row LIMIT 1");
    expect(r).toEqual({ _row: 1, c0: "E1" });
  });

  it("keeps mixed-type columns as text and detects an all-empty column", async () => {
    const text = csv(["id", "mixed", "blank", "when"], [["1", "12", null, at(0)], ["2", "abc", null, at(1)], ["3", "7.5", null, "not a date"]]);
    const { profile } = await profileText(db, text);
    const byName = Object.fromEntries(profile.columns.map((c) => [c.name, c]));
    expect(byName.mixed.numeric.ok).toBe(2);
    expect(byName.mixed.type).not.toBe("numeric");
    expect(byName.blank.type).toBe("empty");
    expect(byName.blank.nullPct).toBe(1);
    expect(byName.when.timestamp!.ok).toBe(2);
  });

  it("refuses an empty file and a header without rows", async () => {
    await rejects(loadIntoSource(db, "csv", { bytes: bytes("") }), "empty");
    await rejects(loadIntoSource(db, "csv", { bytes: bytes("encounter_id,arrival_time\n") }), "empty");
  });

  it("reports unreadable text in plain language", async () => {
    const invalidUtf8 = new Uint8Array([0x69, 0x64, 0x2c, 0x61, 0x0a, 0x31, 0x2c, 0xff, 0xfe, 0x0a]);
    const e = await rejects(loadIntoSource(db, "csv", { bytes: invalidUtf8 }), "encoding");
    expect(e.message).toMatch(/UTF-8/);
  });

  it("never repeats the engine's error text, which can quote row values", () => {
    const e = csvErrorMessage('Error when sniffing file: Line: 3 has too many columns. Original line: "SECRETVALUE,2,3"');
    expect(e.code).toBe("malformed");
    expect(e.message).toContain("near line 3");
    expect(e.message).not.toContain("SECRETVALUE");
  });

  it("loads a large but supported file (100,000 rows)", { timeout: 60_000 }, async () => {
    const lines = ["encounter_id,department,arrival_time,departure_time"];
    for (let i = 0; i < 100_000; i++) lines.push(`E${i},D${i % 7},${at(i % 5000)},${at((i % 5000) + 30 + (i % 400))}`);
    const { loaded, profile } = await profileText(db, lines.join("\n"));
    expect(loaded.rows).toBe(100_000);
    expect(profile.rows).toBe(100_000);
    expect(profile.columns[2].type).toBe("timestamp");
  });

  it("detects day-first and month-first timestamps, and asks when both read every value", async () => {
    const us = await profileText(db, csv(["id", "t"], [["1", "01/25/2026 08:00"], ["2", "02/13/2026 09:30"]]));
    expect(us.profile.columns[1].timestamp!.format).toBe("mdy");
    const both = await profileText(db, csv(["id", "t"], [["1", "01/02/2026 08:00"], ["2", "03/04/2026 09:30"]]));
    expect(both.profile.columns[1].timestamp!.dateOrderAmbiguous).not.toBeNull();
  });

  it("flags personal information by name and by value pattern", async () => {
    const text = csv(["id", "mrn", "contact", "arrival_time"], [["1", "A1", "a@example.org", at(0)], ["2", "A2", "b@example.org", at(1)]]);
    const { profile } = await profileText(db, text);
    expect(profile.columns[1].sensitive).toMatch(/medical record/);
    expect(profile.columns[2].sensitive).toMatch(/email/);
    expect(profile.columns[0].sensitive).toBeNull();
  });
});

describe("XLSX", () => {
  const rows = [
    ["specimen_id", "test", "collection_time", "result_time"],
    ["S1", "CBC", "2026-01-05 08:00", "2026-01-05 08:45"],
    ["S2", "TSH", "2026-01-05 09:00", "2026-01-05 11:30"],
  ];

  it("reads a valid workbook into the same source table as CSV", async () => {
    const { book, sheets } = openWorkbook(workbook({ Lab: rows }));
    expect(sheets).toEqual([{ name: "Lab", rows: 3, columns: 4 }]);
    const s = sheetToCsv(book, "Lab", LIMITS.maxRows);
    const loaded = await loadIntoSource(db, "xlsx", { sheetCsv: s.csv, header: s.header, sheet: "Lab" });
    expect(loaded.rows).toBe(2);
    expect(loaded.sheet).toBe("Lab");
    const profile = await profileSource(db, loaded.names);
    expect(profile.columns.map((c) => c.type).slice(2)).toEqual(["timestamp", "timestamp"]);
  });

  it("lists every worksheet of a multi-sheet workbook and reads the chosen one", async () => {
    const { book, sheets } = openWorkbook(workbook({ Notes: [["Read me"], ["Exported for evaluation"]], Lab: rows }));
    expect(sheets.map((s) => s.name)).toEqual(["Notes", "Lab"]);
    const s = sheetToCsv(book, "Lab", LIMITS.maxRows);
    expect(s.header).toEqual(rows[0]);
    expect(s.rows).toBe(2);
  });

  it("converts Excel date cells to ISO timestamps", () => {
    // Excel stores date-times as serial day numbers with a date format (no time zone).
    const serial = (Date.UTC(2026, 0, 5, 8, 30) - Date.UTC(1899, 11, 30)) / 86_400_000;
    const ws = XLSX.utils.aoa_to_sheet([["id", "t"], ["1", { t: "n", v: serial, z: "yyyy-mm-dd hh:mm" }]]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "S");
    const book = openWorkbook(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer)).book;
    expect(sheetToCsv(book, "S", 10).csv).toMatch(/2026-01-05[ T]08:30/);
  });

  it("refuses a corrupt workbook and an empty sheet", () => {
    expect(() => openWorkbook(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4, 5]))).toThrow(SheetError);
    const { book } = openWorkbook(workbook({ Empty: [], Lab: rows }));
    expect(() => sheetToCsv(book, "Empty", 10)).toThrow(SheetError);
  });
});
