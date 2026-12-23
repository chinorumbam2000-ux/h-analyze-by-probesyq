import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLoad } from "./data/context";
import type { AboutTab } from "./components/Panels";
import { About, REPO_URL } from "./components/Panels";
import { AssuranceProvider } from "./interpret/assurance";
import Page from "./pages/Page";
import { ASK_PAGE, PAGES, WORKSPACE_PAGE, hrefFor, useRoute } from "./lib/route";
import { askBridge } from "./workspace/bridge";

// Ask H-Analyze loads on demand: dashboard visitors do not download its registry or code.
const Ask = lazy(() => import("./pages/Ask"));
// The Healthcare Data Workspace (and DuckDB-Wasm) loads only when a visitor opens it.
const Workspace = lazy(() => import("./pages/Workspace"));

export default function App() {
  const boot = useLoad((p) => Promise.all([p.manifest(), p.registry(), p.buildInfo(), p.assurance()]), "boot");
  const [route, go] = useRoute();
  const bridge = useSyncExternalStore(askBridge.subscribe, askBridge.getSnapshot);
  const [about, setAbout] = useState<AboutTab | null>(null);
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
  const [manifest, registry, build, assurance] = boot.data;
  const tier = manifest.data_tier;

  return (
    <AssuranceProvider value={assurance}>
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
            {route.page.slug === WORKSPACE_PAGE.slug || (route.page.slug === ASK_PAGE.slug && bridge.context === "workspace" && bridge.link) ? (
              <span className="tier-badge" data-testid="tier-badge" title="Your file is processed locally in this browser and is not uploaded by H-Analyze.">
                Healthcare Data Workspace · processed locally
              </span>
            ) : (
              <span className="tier-badge" data-testid="tier-badge" title={tier.scope_note}>
                {tier.label}
              </span>
            )}
            <button type="button" className="btn-ghost" aria-haspopup="dialog" onClick={() => setAbout("method")}>
              About &amp; technical proof
            </button>
            <a
              href={hrefFor(WORKSPACE_PAGE.slug)}
              className="btn-primary nav-workspace"
              data-testid="nav-workspace"
              aria-current={route.page.slug === WORKSPACE_PAGE.slug ? "page" : undefined}
              onClick={(e) => {
                e.preventDefault();
                go(WORKSPACE_PAGE.slug);
              }}
            >
              {WORKSPACE_PAGE.nav}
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
          <>
            <p className="intro">
              H-Analyze examines ED and laboratory turnaround times with a tested dbt/DuckDB pipeline and governed metrics, on real de-identified MIMIC-IV data.
            </p>
            <ul className="modes" aria-label="Two ways to use H-Analyze" data-testid="modes">
              <li className="mode-option">
                <p className="mode-title">Explore Public Analytics</p>
                <p className="mode-text">Governed ED and laboratory metrics from de-identified MIMIC-IV data, below and on the pages above.</p>
                <button type="button" className="btn-link" onClick={() => main.current?.querySelector<HTMLElement>(".page-head")?.scrollIntoView({ block: "start" })}>
                  Explore Public Analytics
                </button>
              </li>
              <li className="mode-option">
                <p className="mode-title">Analyze Your Data</p>
                <p className="mode-text">Map your own laboratory or ED workflow file and get a governed analysis. Processed locally in this browser; not uploaded.</p>
                <a
                  href={hrefFor(WORKSPACE_PAGE.slug)}
                  className="btn-link"
                  onClick={(e) => {
                    e.preventDefault();
                    go(WORKSPACE_PAGE.slug);
                  }}
                >
                  Analyze Your Data
                </a>
              </li>
            </ul>
          </>
        )}
        {route.page.slug === WORKSPACE_PAGE.slug ? (
          <Suspense fallback={<p className="loading">Loading the Healthcare Data Workspace…</p>}>
            <Workspace registry={registry} onGo={go} />
          </Suspense>
        ) : route.page.slug === ASK_PAGE.slug ? (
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
            {tier.label} · Data: PhysioNet ·{" "}
            <button type="button" className="btn-link" onClick={() => setAbout("method")}>
              Methodology
            </button>{" "}
            · <a href={REPO_URL}>Source</a>
          </p>
        </div>
      </footer>
      <About tab={about} onTab={setAbout} onClose={() => setAbout(null)} manifest={manifest} registry={registry} build={build} assurance={assurance} />
    </AssuranceProvider>
  );
}
