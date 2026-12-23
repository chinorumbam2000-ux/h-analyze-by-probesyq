import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useLoad } from "./data/context";
import { Methodology, ProofDrawer, REPO_URL } from "./components/Panels";
import Page from "./pages/Page";
import { ASK_PAGE, PAGES, hrefFor, useRoute } from "./lib/route";

// Ask H-Analyze loads on demand: dashboard visitors do not download its registry or code.
const Ask = lazy(() => import("./pages/Ask"));

export default function App() {
  const boot = useLoad((p) => Promise.all([p.manifest(), p.registry(), p.buildInfo()]), "boot");
  const [route, go] = useRoute();
  const [panel, setPanel] = useState<null | "method" | "proof">(null);
  const main = useRef<HTMLElement>(null);
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    main.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: false });
  }, [route.page.slug]);

  if (boot.status === "error") {
    return (
      <main className="shell" role="alert">
        <h1 className="page-title">H-Analyze by ProbeSyQ</h1>
        <p>The dashboard snapshot could not be loaded. No numbers are shown rather than stale ones.</p>
        <p className="text-secondary">{boot.error.message}</p>
      </main>
    );
  }
  if (boot.status === "loading") return <p className="loading shell">Loading H-Analyze…</p>;
  const [manifest, registry, build] = boot.data;
  const tier = manifest.data_tier;

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="site-header">
        <div className="shell header-row">
          <div className="brand">
            <a href={hrefFor("overview")} className="brand-title" onClick={(e) => (e.preventDefault(), go("overview"))}>
              H-Analyze <span className="text-secondary font-normal">by ProbeSyQ</span>
            </a>
            <p className="brand-sub">Healthcare Analytics Engineering &amp; Decision Intelligence</p>
          </div>
          <div className="header-actions">
            <span className="tier-badge" data-testid="tier-badge" title={tier.scope_note}>
              {tier.label}
            </span>
            <button type="button" className="btn-ghost" onClick={() => setPanel("method")}>
              Methodology &amp; data
            </button>
            <button type="button" className="btn-ghost" onClick={() => setPanel("proof")}>
              Technical proof
            </button>
            <a className="btn-ghost" href={REPO_URL} rel="noopener">
              GitHub
            </a>
          </div>
        </div>
        <nav className="shell nav" aria-label="Dashboard pages">
          <ul>
            {PAGES.map((p) => (
              <li key={p.slug}>
                <a
                  href={hrefFor(p.slug)}
                  aria-current={p.slug === route.page.slug ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    go(p.slug);
                  }}
                >
                  {p.nav}
                </a>
              </li>
            ))}
            <li>
              <a
                href={hrefFor(ASK_PAGE.slug)}
                className="nav-ask"
                aria-current={route.page.slug === ASK_PAGE.slug ? "page" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  go(ASK_PAGE.slug);
                }}
              >
                {ASK_PAGE.nav}
              </a>
            </li>
          </ul>
        </nav>
      </header>
      <main id="main" ref={main} className="shell">
        {route.page.slug === "overview" && (
          <section className="intro" aria-label="About H-Analyze">
            <p>
              H-Analyze transforms healthcare operational data through tested analytical models and governed metrics into interactive dashboards and
              evidence-grounded decision support.
            </p>
            <p className="text-secondary">
              Explore healthcare turnaround-time analytics built from a tested dbt/DuckDB pipeline using real open MIMIC demo data. {tier.scope_note}
            </p>
          </section>
        )}
        {route.page.slug === ASK_PAGE.slug ? (
          <Suspense fallback={<p className="loading">Loading Ask H-Analyze…</p>}>
            <Ask manifest={manifest} registry={registry} onGo={go} />
          </Suspense>
        ) : (
          <Page
            key={route.page.slug}
            def={route.page}
            filter={route.filter}
            focus={route.focus}
            manifest={manifest}
            registry={registry}
            onFilter={(f) => go(route.page.slug, f)}
            onGo={go}
          />
        )}
      </main>
      <footer className="site-footer">
        <div className="shell">
          <p>
            <strong>{tier.label}.</strong> An interactive analytical dashboard: a static recruiter demo backed by reproducible governed analytics. Not a
            clinical system and not clinical advice.
          </p>
          <p className="text-secondary">
            Data: MIMIC-IV and MIMIC-IV-ED demo subsets (PhysioNet, open access). Snapshot generated {manifest.generated_at.slice(0, 10)}.{" "}
            <a href={REPO_URL}>Source, ADRs and tests</a>
          </p>
        </div>
      </footer>
      <Methodology open={panel === "method"} onClose={() => setPanel(null)} manifest={manifest} registry={registry} />
      <ProofDrawer open={panel === "proof"} onClose={() => setPanel(null)} manifest={manifest} registry={registry} build={build} />
    </>
  );
}
