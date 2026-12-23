// The workspace SQL surface on DuckDB-Wasm's Node build (same WebAssembly engine and version as
// the browser), so unit tests run the real ingestion, profiling, model and analytics SQL.
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import * as duckdb from "@duckdb/duckdb-wasm/blocking";
import type { SqlEngine, SqlRow, SqlValue } from "../../../src/workspace/db";
import { plain } from "../../../src/workspace/db";

const require = createRequire(import.meta.url);
const DIST = dirname(require.resolve("@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs"));

export class NodeEngine implements SqlEngine {
  private constructor(
    private readonly db: duckdb.DuckDBBindings,
    private readonly conn: duckdb.DuckDBConnection,
  ) {}

  static async create(): Promise<NodeEngine> {
    const db = await duckdb.createDuckDB(
      {
        mvp: { mainModule: resolve(DIST, "duckdb-mvp.wasm"), mainWorker: resolve(DIST, "duckdb-node-mvp.worker.cjs") },
        eh: { mainModule: resolve(DIST, "duckdb-eh.wasm"), mainWorker: resolve(DIST, "duckdb-node-eh.worker.cjs") },
      },
      new duckdb.VoidLogger(),
      duckdb.NODE_RUNTIME,
    );
    await db.instantiate();
    db.open({ path: ":memory:", query: { castBigIntToDouble: true, castDecimalToDouble: true } });
    const conn = db.connect();
    conn.query("SET autoinstall_known_extensions = false; SET autoload_known_extensions = false;");
    return new NodeEngine(db, conn);
  }

  async registerFile(name: string, bytes: Uint8Array) {
    this.db.registerFileBuffer(name, bytes);
  }
  async dropFile(name: string) {
    this.db.dropFile(name);
  }
  async run(sql: string) {
    this.conn.query(sql);
  }
  async rows(sql: string, params: SqlValue[] = []): Promise<SqlRow[]> {
    const table = params.length ? this.conn.prepare(sql).query(...params) : this.conn.query(sql);
    const names = table.schema.fields.map((f) => f.name);
    return table.toArray().map((r) => {
      const j = r.toJSON() as Record<string, unknown>;
      const o: SqlRow = {};
      for (const n of names) o[n] = plain(j[n]);
      return o;
    });
  }
  async dispose() {
    this.conn.close();
    this.db.reset();
  }
}
