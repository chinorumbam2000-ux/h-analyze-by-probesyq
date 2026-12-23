// Data Quality & Pipeline: lineage and the three source data-quality findings. Every number is read from
// the snapshot (manifest, registry counts and governed results); the text explains treatment.
import type { Manifest, ProductPage, Registry, Row, Visual } from "../data/types";
import { cellText, dimValue } from "../lib/present";

/** Display names of the source datasets recorded in manifest.generated_from (PhysioNet titles). */
const DATASET_NAMES: Record<string, string> = { mimic_iv_demo: "MIMIC-IV Demo", mimic_iv_ed_demo: "MIMIC-IV-ED Demo" };

function visual(page: ProductPage, key: string): Visual | undefined {
  return page.visuals.find((v) => v.key === key);
}

function layerRow(page: ProductPage, layer: string): Row | undefined {
  return visual(page, "pipeline_by_layer")?.result?.rows.find((r) => dimValue(r, "pipeline_layer") === layer);
}

function num(n: number | undefined): string {
  return typeof n === "number" ? n.toLocaleString("en-US") : "–";
}

export function PipelineLineage({ page, manifest, registry }: { page: ProductPage; manifest: Manifest; registry: Registry }) {
  const rel = manifest.pipeline.relations_by_type;
  const src = visual(page, "kpi_source_rows")?.result?.rows[0];
  const rows = (layer: string) => cellText(layerRow(page, layer)?.values.pipeline_relation_rows);
  const datasets = manifest.generated_from.datasets.map((d) => `${DATASET_NAMES[d.dataset] ?? d.dataset.replaceAll("_", " ")} v${d.version}`).join(", ");
  const stages: { name: string; detail: string }[] = [
    { name: "Open MIMIC Demo", detail: datasets },
    { name: "Source Acquisition", detail: "Download with bounded retries; SHA-256 checksums verified" },
    { name: "DuckDB Raw", detail: `${num(rel.source)} source tables · ${cellText(src?.values.pipeline_raw_rows)} rows` },
    { name: "dbt Staging", detail: `${rows("staging")} rows · ${cellText(src?.values.pipeline_rows_lost)} rows lost` },
    { name: "Intermediate Models", detail: `${rows("intermediate")} rows` },
    { name: "Facts / Dimensions", detail: `${rows("core")} rows in core facts and dimensions` },
    { name: "Governed Metrics", detail: `${registry.counts.metrics} metrics · ${registry.counts.dimensions} dimensions` },
    { name: "Dashboard Data Products", detail: `${registry.counts.products} products · ${registry.counts.visuals} visuals · disclosure-audited` },
    { name: "H-Analyze", detail: "This static dashboard" },
  ];
  return (
    <section className="card card-wide" aria-labelledby="lineage-h" data-testid="pipeline-lineage">
      <header className="card-head">
        <p className="eyebrow">Pipeline lineage</p>
        <h3 id="lineage-h" className="card-question">
          How does a source row become a number on this page?
        </h3>
      </header>
      <ol className="lineage">
        {stages.map((s, i) => (
          <li key={s.name} className="lineage-step">
            <span className="lineage-index" aria-hidden="true">
              {i + 1}
            </span>
            <span className="lineage-name">{s.name}</span>
            <span className="lineage-detail">{s.detail}</span>
          </li>
        ))}
      </ol>
      <p className="hint">
        {num(rel.model)} dbt models, {num(rel.seed)} seeds and {num(rel.source)} sources; dbt tests: {num(manifest.pipeline.tests_passed)} passed,{" "}
        {num(manifest.pipeline.tests_warned)} warned, {num(manifest.pipeline.tests_failed)} failed.
      </p>
    </section>
  );
}

type Treatment = "Flagged" | "Excluded" | "Counted";

export function Findings({ page }: { page: ProductPage }) {
  const flags = visual(page, "finding_ed_flags")?.result?.rows[0]?.values;
  const neg = visual(page, "finding_negative_admission")?.result?.rows[0]?.values;
  const items: { title: string; observed: string; treated: string; status: Treatment[] }[] = [
    {
      title: "Hospital admission id vs ED disposition",
      observed: `${cellText(flags?.ed_hadm_disposition_mismatch_rate)} of ${flags?.ed_hadm_disposition_mismatch_rate?.n?.toLocaleString("en-US") ?? "–"} ED stays that carry a hospital admission id do not have an ADMITTED disposition (mostly observation stays discharged home).`,
      treated:
        "Kept as recorded and flagged; not corrected. Admission-based measures use stays with disposition ADMITTED and a linked admission, so these stays are outside that population.",
      status: ["Flagged", "Counted"],
    },
    {
      title: "Pyxis medication charting outside the ED stay",
      observed: `${cellText(flags?.ed_pyxis_outside_window_rate)} of ${flags?.ed_pyxis_outside_window_rate?.n?.toLocaleString("en-US") ?? "–"} stays with Pyxis rows have rows charted before arrival or after departure.`,
      treated:
        "Out-of-window rows are kept in the source and flagged, but are not used for the arrival-to-first-Pyxis milestone, which only reads in-stay rows.",
      status: ["Flagged", "Excluded"],
    },
    {
      title: "Negative arrival-to-admission interval",
      observed: `${cellText(neg?.tat_excluded_volume)} of ${cellText(neg?.tat_population_volume)} admitted ED stays has a hospital admission time before ED arrival.`,
      treated:
        "Excluded from ED arrival-to-admission statistics with the reason negative_duration, and counted in the exclusion accounting below. Not removed from other measures.",
      status: ["Excluded", "Counted"],
    },
  ];
  return (
    <section className="card card-wide" aria-labelledby="findings-h" data-testid="findings">
      <header className="card-head">
        <p className="eyebrow">Source data-quality findings</p>
        <h3 id="findings-h" className="card-question">
          What issues did the source data contain, and how does the pipeline handle them?
        </h3>
      </header>
      <div className="findings">
        {items.map((f) => (
          <div key={f.title} className="finding">
            <h4>{f.title}</h4>
            <p className="tags">
              {f.status.map((s) => (
                <span key={s} className={`tag tag-${s.toLowerCase()}`}>
                  {s}
                </span>
              ))}
            </p>
            <dl>
              <dt>Observed</dt>
              <dd>{f.observed}</dd>
              <dt>Treatment</dt>
              <dd>{f.treated}</dd>
            </dl>
          </div>
        ))}
      </div>
      <p className="hint">These are real warnings from the dbt tests, kept visible on purpose; none is fixed by excluding data more broadly.</p>
    </section>
  );
}
