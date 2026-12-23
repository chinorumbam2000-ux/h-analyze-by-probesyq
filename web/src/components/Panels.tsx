// "About & technical proof": one dialog with two tabs, Methodology & data and Technical proof.
// Counts are read from the snapshot manifest, the registry, build_info.json and analytical_assurance.json (written from real
// test reports by the build); none is typed by hand.
import { useEffect, useRef } from "react";
import type { KeyboardEvent } from "react";
import type { ReactNode } from "react";
import type { AnalyticalAssurance, BuildInfo, Manifest, Registry } from "../data/types";
import { datasetList } from "../lib/present";

export const REPO_URL = "https://github.com/chinorumbam2000-ux/h-analyze-by-probesyq";
export const PHYSIONET_URL = "https://physionet.org/";

function Dialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="modal" onClose={onClose} aria-labelledby="about-h">
      <div className="dialog-head">
        <h2 id="about-h">{title}</h2>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Close<span className="sr-only"> {title}</span>
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

function n(x: number | undefined | null): string {
  return typeof x === "number" ? x.toLocaleString("en-US") : "–";
}

/** One expandable group of the About dialog: a title, a one-line summary, then the detail. */
function Group({ title, summary, open = false, children, testId }: { title: string; summary: string; open?: boolean; children: ReactNode; testId?: string }) {
  return (
    <details className="about-group" open={open} data-testid={testId}>
      <summary>
        <span className="about-group-title">{title}</span>
        <span className="about-group-sum">{summary}</span>
      </summary>
      <div className="about-group-body">{children}</div>
    </details>
  );
}

function Methodology({ manifest, registry }: { manifest: Manifest; registry: Registry }) {
  return (
    <>
      <Group title="Data" summary={manifest.data_tier.label} open>
        <p>
          <strong>{manifest.data_tier.label}.</strong> {manifest.data_tier.scope_note}
        </p>
        <p>
          The public H-Analyze environment uses the openly accessible MIMIC-IV and MIMIC-IV-ED sample datasets: real, de-identified healthcare records
          provided for public access. Results describe this public sample and should not be interpreted as hospital-wide performance.
        </p>
        <p>
          Sources: {datasetList(manifest.generated_from.datasets)} (PhysioNet, open access). The credentialed full MIMIC-IV data are never used in this
          website, its build or its hosting.
        </p>
        <p>{registry.calendar_rule} Calendar trends and date filters are therefore not offered.</p>
        <p>H-Analyze is an operational analytics application, not a clinical system, and gives no clinical advice.</p>
      </Group>
      <Group title="Calculations" summary="Governed metrics from eligible detail rows">
        <ul>
          <li>The build downloads the open sample datasets, verifies SHA-256 checksums, and builds a DuckDB warehouse with dbt (staging, intermediate, facts and dimensions), with data tests.</li>
          <li>A governed metric registry defines every metric once. A controlled query engine computes medians and percentiles from eligible detail rows at query time, never from pre-aggregated groups.</li>
          <li>The dashboard reads a static snapshot exported by that engine during the build. The browser receives aggregates only, no rows, and computes nothing.</li>
          <li>Stage means can be decomposed additively; medians cannot. Workflow stage views include only complete paths, where every stage is measurable.</li>
          <li>Exclusion accounting is shown exactly: it describes pipeline processing, not a patient group.</li>
          <li>Each chart&apos;s menu (•••) opens its details: why that view was chosen, its known limitation and technical notes.</li>
        </ul>
      </Group>
      <Group title="Targets" summary="Illustrative, not clinical standards">
        <p>
          Every target here is an <strong>illustrative target</strong>: a threshold for the sample, not a clinical, regulatory or hospital standard.
          Status (within, approaching, outside) is assigned by the governed engine.
        </p>
      </Group>
      <Group title="Privacy" summary="Aggregates only; small cells withheld">
        <ul>
          {registry.disclosure.notes.map((t) => (
            <li key={t}>{t}</li>
          ))}
          <li>One filter at a time: combining filters would cut groups below the disclosure threshold.</li>
          <li>No patient, encounter or specimen identifiers, raw timestamps or clinical result values are published. An automated scan of the built site enforces this.</li>
        </ul>
      </Group>
      <Group title="Interpretation" summary="Descriptive and rule-based; not causal">
        <ul>
          {registry.interpretation.allowed.map((t) => (
            <li key={t}>{t}</li>
          ))}
          <li>Key findings and “Interpret” panels are produced by fixed, documented rules from the figures shown; no AI language model is used.</li>
          <li>Data reliability (Strong, Moderate or Limited) describes the data behind a result; it is not statistical confidence.</li>
        </ul>
        <p className="text-secondary">Not allowed: {registry.interpretation.not_allowed.join(" ")}</p>
      </Group>
      <p className="about-foot">
        Full methodology, ADRs and code: <a href={REPO_URL}>{REPO_URL.replace("https://", "")}</a>
      </p>
    </>
  );
}

const FAMILY_LABEL: Record<string, string> = {
  count: "counts",
  quantile: "quantiles (median, P10–P90)",
  mean: "means",
  total: "totals",
  rate: "shares and rates",
  min_max: "minimum and maximum",
  stage: "stage contribution",
  target_status: "target status",
};

const SUPERSCRIPT: Record<string, string> = { "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };

function sci(x: number): string {
  if (x === 0) return "0 (exact)";
  const [mantissa, exponent] = x.toExponential(1).split("e");
  return `${mantissa} × 10${[...exponent.replace("+", "")].map((c) => SUPERSCRIPT[c] ?? c).join("")}`;
}

/** "format equivalence lab: CSV = XLSX = Parquet" → "Lab golden file: CSV = XLSX = Parquet". */
const formatCheck = (s: string) => s.replace(/^format equivalence (\w+): /, (_, n: string) => `${n === "ed" ? "ED" : n === "lab" ? "Lab" : n} golden file: `);

/** Analytical assurance (ADR-012): every figure comes from this build's analytical_assurance.json. */
function Assurance({ a }: { a: AnalyticalAssurance | null }) {
  if (!a) {
    return (
      <p className="text-secondary" data-testid="assurance-missing">
        Assurance results are added by the CI build (analytical_assurance.json); not available in this local build.
      </p>
    );
  }
  const ws = a.engines_compared.find((e) => e.datasets !== undefined);
  const pub = a.engines_compared.find((e) => e.warehouses);
  return (
    <>
      <p className="text-secondary">{a.standard}</p>
      <dl className="proof" data-testid="assurance-list">
        <div>
          <dt>Result</dt>
          <dd data-testid="assurance-status">
            {a.public_wording.calculation_verification} · {a.public_wording.analytical_checks}
          </dd>
        </div>
        <div>
          <dt>Statistical contract</dt>
          <dd>
            Version {a.contract_version} · {a.calculations_tested.length} calculations · quantiles {a.quantile_definition}
          </dd>
        </div>
        {pub && (
          <div>
            <dt>Published pipeline</dt>
            <dd>
              {pub.engine} vs {pub.compared_with}: {n(pub.requests)} governed requests on the {pub.warehouses!.join(" and ")} warehouse{pub.warehouses!.length > 1 ? "s" : ""}
            </dd>
          </div>
        )}
        {ws && (
          <div>
            <dt>Healthcare Data Workspace</dt>
            <dd>
              {ws.engine} vs {ws.compared_with}: {n(a.randomized_datasets.count)} seeded datasets ({n(a.randomized_datasets.rows ?? 0)} rows), {a.fixtures.length} hand-derived golden files
            </dd>
          </div>
        )}
        <div>
          <dt>File formats</dt>
          <dd>{a.format_equivalence.map(formatCheck).join(" · ")}</dd>
        </div>
        <div>
          <dt>Comparisons</dt>
          <dd>
            {n(a.comparisons.total)} compared · {n(a.failed_comparisons)} failed · {n(a.invariants.checked)} invariants checked · {n(a.interpretation.comparisons)} interpretation facts checked
          </dd>
        </div>
        <div>
          <dt>Largest numeric difference</dt>
          <dd>
            {Object.entries(a.max_abs_difference)
              .map(([k, v]) => `${FAMILY_LABEL[k] ?? k}: ${sci(v)}`)
              .join(" · ")}{" "}
            (tolerance {sci(a.tolerance.absolute)}; published values are rounded to 6 decimals)
          </dd>
        </div>
        <div>
          <dt>Assurance run</dt>
          <dd className="break-all">
            {a.build.generated_at.replace("T", " ").replace("Z", " UTC")}
            {a.build.commit ? ` · commit ${a.build.commit.slice(0, 7)}` : ""}
          </dd>
        </div>
      </dl>
    </>
  );
}

function Proof({ manifest, registry, build, assurance }: { manifest: Manifest; registry: Registry; build: BuildInfo | null; assurance: AnalyticalAssurance | null }) {
  const p = manifest.pipeline;
  const audit = manifest.disclosure.audit;
  const suites = build ? Object.entries(build.test_suites) : [];
  return (
    <>
      <p className="text-secondary">Generated by this build from the pipeline&apos;s own records; nothing here is typed by hand.</p>
      <Group title="Pipeline" summary={`${n(p.relations_by_type.model)} dbt models · ${n(p.tests_passed)} data tests passed · disclosure audit ${audit.result}`} open>
        <dl className="proof" data-testid="proof-list">
          <div>
            <dt>dbt project</dt>
            <dd>
              {n(p.relations_by_type.model)} models · {n(p.relations_by_type.seed)} seeds · {n(p.relations_by_type.source)} sources
            </dd>
          </div>
          <div>
            <dt>dbt data tests</dt>
            <dd>
              {n(p.tests_passed)} passed · {n(p.tests_warned)} warned · {n(p.tests_failed)} failed
            </dd>
          </div>
          <div>
            <dt>Governed registry</dt>
            <dd>
              {registry.counts.metrics} metrics · {registry.counts.dimensions} dimensions · {registry.counts.products} data products · {registry.counts.visuals} visuals
            </dd>
          </div>
          <div>
            <dt>Disclosure audit</dt>
            <dd>
              {audit.result}: {n(audit.withheld_cells)} of {n(audit.patient_derived_cells)} patient-derived cells withheld ({n(audit.withheld_primary)} small,{" "}
              {n(audit.withheld_complementary)} complementary); {n(audit.audited_counts)} counts checked exactly
            </dd>
          </div>
          <div>
            <dt>dbt run</dt>
            <dd className="break-all">{manifest.generated_from.dbt_invocation_id}</dd>
          </div>
        </dl>
      </Group>
      <Group
        title="Analytical assurance"
        summary={assurance ? `${assurance.public_wording.analytical_checks} · ${n(assurance.comparisons.total)} comparisons, ${n(assurance.failed_comparisons)} failed` : "Not available in this local build"}
        open
        testId="assurance-group"
      >
        <Assurance a={assurance} />
      </Group>
      <Group title="Testing" summary={suites.length ? suites.map(([name, s]) => `${name} ${n(s.passed)} passed`).join(" · ") : "Counts are added by the CI build"}>
        <dl className="proof" data-testid="test-list">
          {suites.map(([name, s]) => (
            <div key={name}>
              <dt>{name} tests</dt>
              <dd>
                {n(s.passed)} passed · {n(s.failures + s.errors)} failed · {n(s.skipped)} skipped
              </dd>
            </div>
          ))}
          {!build && (
            <div>
              <dt>Application tests</dt>
              <dd>Counts are added by the CI build (build_info.json); not available in this local build.</dd>
            </div>
          )}
        </dl>
      </Group>
      <Group title="Build" summary={build?.commit ? `Commit ${build.commit.slice(0, 7)} · static snapshot` : "Static snapshot"}>
        <dl className="proof">
          <div>
            <dt>Snapshot</dt>
            <dd>
              Generated {manifest.generated_at.replace("T", " ").replace("+00:00", " UTC")} · {Object.keys(manifest.files).length + 1} files · row-level data: none
            </dd>
          </div>
          {build?.commit && (
            <div>
              <dt>Commit</dt>
              <dd>
                <a href={`${REPO_URL}/commit/${build.commit}`}>{build.commit}</a>
              </dd>
            </div>
          )}
          <div>
            <dt>Stack</dt>
            <dd>Python 3.13 · dbt-core + DuckDB · governed metric registry and query engine · React, TypeScript, Vite, Tailwind, ECharts · GitHub Actions · GitHub Pages</dd>
          </div>
        </dl>
        <p className="text-secondary">
          A static public analytics build backed by reproducible governed analytics: there is no live backend; the snapshot is rebuilt from source on every deploy.
        </p>
      </Group>
    </>
  );
}

export type AboutTab = "method" | "proof";
const TABS: { key: AboutTab; label: string }[] = [
  { key: "method", label: "Methodology & data" },
  { key: "proof", label: "Technical proof" },
];

export function About({
  tab,
  onTab,
  onClose,
  manifest,
  registry,
  build,
  assurance = null,
}: {
  tab: AboutTab | null;
  onTab: (t: AboutTab) => void;
  onClose: () => void;
  manifest: Manifest;
  registry: Registry;
  build: BuildInfo | null;
  assurance?: AnalyticalAssurance | null;
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = tab ?? "method";
  // Tabs pattern: arrow keys move between the two tabs; Tab moves into the panel.
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
    onTab(TABS[next].key);
    tabs.current[next]?.focus();
  };
  return (
    <Dialog open={tab !== null} onClose={onClose} title="About H-Analyze">
      <div role="tablist" aria-label="About H-Analyze" className="tabs">
        {TABS.map((t, i) => (
          <button
            key={t.key}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`about-tab-${t.key}`}
            aria-selected={current === t.key}
            aria-controls={`about-panel-${t.key}`}
            tabIndex={current === t.key ? 0 : -1}
            onClick={() => onTab(t.key)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`about-panel-${current}`} aria-labelledby={`about-tab-${current}`} tabIndex={0} className="tab-panel">
        {current === "method" ? <Methodology manifest={manifest} registry={registry} /> : <Proof manifest={manifest} registry={registry} build={build} assurance={assurance} />}
      </div>
    </Dialog>
  );
}
