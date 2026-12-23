// Local analytical engine for the Healthcare Data Workspace (ADR-011).
// DuckDB-Wasm runs in its own Web Worker, in memory only (no OPFS, no IndexedDB): the
// selected file is copied into the worker's memory and disappears when the workspace is
// cleared (the worker is terminated) or the page is refreshed. The WebAssembly modules and
// workers are bundled with the site (no CDN), extension auto-install is disabled, and the
// logger is silent, so no query text or value is written to the console.
import * as duckdb from "@duckdb/duckdb-wasm";
import ehWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import mvpWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url";
import ehWasm from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import mvpWasm from "@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url";

const BUNDLES: duckdb.DuckDBBundles = {
  mvp: { mainModule: mvpWasm, mainWorker: mvpWorker },
  eh: { mainModule: ehWasm, mainWorker: ehWorker },
};

export type SqlValue = string | number | boolean | null;
export type SqlRow = Record<string, SqlValue>;

/** The SQL surface the workspace uses (LocalDB in the browser; a Node build of DuckDB-Wasm in tests). */
export interface SqlEngine {
  registerFile(name: string, bytes: Uint8Array): Promise<void>;
  dropFile(name: string): Promise<void>;
  run(sql: string): Promise<void>;
  rows(sql: string, params?: SqlValue[]): Promise<SqlRow[]>;
  dispose(): Promise<void>;
}

export class EngineUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EngineUnavailable";
  }
}

export function plain(v: unknown): SqlValue {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

export class LocalDB implements SqlEngine {
  private worker: Worker | null = null;
  private db: duckdb.AsyncDuckDB | null = null;
  private conn: duckdb.AsyncDuckDBConnection | null = null;
  private starting: Promise<void> | null = null;
  private files = new Set<string>();

  static supported(): boolean {
    return typeof Worker !== "undefined" && typeof WebAssembly === "object";
  }

  start(): Promise<void> {
    if (!this.starting) {
      this.starting = (async () => {
        if (!LocalDB.supported()) throw new EngineUnavailable("This browser does not support WebAssembly workers, which the local workspace needs.");
        const bundle = await duckdb.selectBundle(BUNDLES);
        this.worker = new Worker(bundle.mainWorker!);
        this.db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), this.worker);
        await this.db.instantiate(bundle.mainModule, bundle.pthreadWorker);
        await this.db.open({ path: ":memory:", query: { castBigIntToDouble: true, castDecimalToDouble: true } });
        this.conn = await this.db.connect();
        // Never fetch extensions from the network: everything the workspace uses is built in.
        await this.conn.query("SET autoinstall_known_extensions = false; SET autoload_known_extensions = false;");
      })();
      this.starting.catch(() => (this.starting = null));
    }
    return this.starting;
  }

  async registerFile(name: string, bytes: Uint8Array): Promise<void> {
    await this.start();
    await this.db!.registerFileBuffer(name, bytes);
    this.files.add(name);
  }

  async dropFile(name: string): Promise<void> {
    if (this.db && this.files.has(name)) {
      await this.db.dropFile(name);
      this.files.delete(name);
    }
  }

  async run(sql: string): Promise<void> {
    await this.start();
    await this.conn!.query(sql);
  }

  async rows(sql: string, params: SqlValue[] = []): Promise<SqlRow[]> {
    await this.start();
    let table;
    if (params.length) {
      const stmt = await this.conn!.prepare(sql);
      try {
        table = await stmt.query(...params);
      } finally {
        await stmt.close();
      }
    } else {
      table = await this.conn!.query(sql);
    }
    const names = table.schema.fields.map((f) => f.name);
    const out: SqlRow[] = [];
    for (const r of table.toArray()) {
      const o: SqlRow = {};
      const j = r.toJSON() as Record<string, unknown>;
      for (const n of names) o[n] = plain(j[n]);
      out.push(o);
    }
    return out;
  }

  /** Release every table and file and terminate the worker (frees all workspace memory). */
  async dispose(): Promise<void> {
    const db = this.db;
    const worker = this.worker;
    this.conn = null;
    this.db = null;
    this.worker = null;
    this.starting = null;
    try {
      if (db) {
        for (const f of this.files) await db.dropFile(f).catch(() => undefined);
        await db.terminate().catch(() => undefined);
      }
    } finally {
      this.files.clear();
      worker?.terminate();
    }
  }
}
