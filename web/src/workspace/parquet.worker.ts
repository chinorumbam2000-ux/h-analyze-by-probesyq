/// <reference lib="webworker" />
// Parquet reader worker for the Healthcare Data Workspace: decoding runs here so a large file
// does not freeze the page. Nothing is sent anywhere but back to the page.
import { ParquetError, parquetToCsv } from "./parquet-convert";

export type ParquetRequest = { bytes: ArrayBuffer; maxRows: number };
export type ParquetResponse = { kind: "table"; header: string[]; csv: string; rows: number } | { kind: "error"; code: string; message: string };

const reply = (msg: ParquetResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);

self.onmessage = async (ev: MessageEvent<ParquetRequest>) => {
  try {
    reply({ kind: "table", ...(await parquetToCsv(new Uint8Array(ev.data.bytes), ev.data.maxRows)) });
  } catch (e) {
    if (e instanceof ParquetError) reply({ kind: "error", code: e.code, message: e.message });
    else reply({ kind: "error", code: "corrupt", message: "The Parquet file could not be read. It may be damaged." });
  }
};
