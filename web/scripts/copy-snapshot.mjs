// Copies the generated public snapshot into web/public/data (gitignored) for the build.
// The snapshot is produced by `h-analyze export-dashboard` from the pipeline in the same
// build; this script never fabricates or edits data. Missing snapshot = clear failure.
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(process.argv[2] ?? resolve(here, "../../generated/dashboard"));
const target = resolve(here, "../public/data");
const manifestPath = resolve(source, "manifest.json");

if (!existsSync(manifestPath)) {
  console.error(`No dashboard snapshot at ${source}.`);
  console.error("Build it first: uv run h-analyze build && uv run h-analyze export-dashboard");
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
if (manifest.format !== "h-analyze-dashboard-snapshot" || manifest.contains_row_level_data !== false) {
  console.error("Refusing: not an H-Analyze public snapshot.");
  process.exit(1);
}
if (manifest.data_tier?.code === "credentialed_full") {
  console.error("Refusing: credentialed snapshots are never published.");
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
cpSync(source, target, { recursive: true });
const extra = process.argv[3];
if (extra && existsSync(extra)) cpSync(extra, resolve(target, "build_info.json"));
console.log(`Snapshot (${manifest.data_tier.label}, ${Object.keys(manifest.files).length} files) -> ${target}`);
