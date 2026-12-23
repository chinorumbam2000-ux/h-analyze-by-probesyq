// Hash routing (GitHub Pages has no server rewrites): #/<page>?<dimension>=<value>[&focus=<visual>]
// "focus" names a visual to scroll to and highlight (deep links from Ask H-Analyze); it is never a filter.
import { useEffect, useState } from "react";
import type { ActiveFilter } from "./filters";

export interface PageDef {
  slug: string;
  product: string;
  nav: string;
  heading: string;
  question: string;
}

export const PAGES: PageDef[] = [
  {
    slug: "overview",
    product: "executive_overview",
    nav: "Executive Overview",
    heading: "Executive Overview",
    question: "How long do ED stays and lab results take, and where does the sample fall against illustrative targets?",
  },
  {
    slug: "ed-flow",
    product: "ed_flow",
    nav: "ED Flow",
    heading: "ED Flow",
    question: "Where does time go in the ED, and how does it differ by acuity, arrival mode and disposition?",
  },
  {
    slug: "lab",
    product: "lab_performance",
    nav: "Laboratory Performance",
    heading: "Laboratory Performance",
    question: "How long do results take, for which priorities, tests, categories and care units, and when?",
  },
  {
    slug: "bottlenecks",
    product: "workflow_bottlenecks",
    nav: "Workflow Bottlenecks",
    heading: "Workflow Bottlenecks",
    question: "Where does measurable healthcare workflow time accumulate?",
  },
  {
    slug: "data-quality",
    product: "data_quality",
    nav: "Data Quality & Pipeline",
    heading: "Data Quality & Pipeline",
    question: "Can these numbers be trusted, and what did the pipeline do with every record?",
  },
];

/** Ask H-Analyze: not a dashboard product, a question layer over the same published results. */
export const ASK_PAGE: PageDef = {
  slug: "ask",
  product: "",
  nav: "Ask H-Analyze",
  heading: "Ask H-Analyze",
  question:
    "Ask questions about the governed healthcare metrics in H-Analyze. Every numerical answer is grounded in approved analytical results.",
};

/** Healthcare Data Workspace: the user's own file, analysed locally in the browser (ADR-011). */
export const WORKSPACE_PAGE: PageDef = {
  slug: "workspace",
  product: "",
  nav: "Analyze Your Data",
  heading: "Healthcare Data Workspace",
  question:
    "Analyze your own laboratory turnaround or emergency department flow data. Your file is processed locally in this browser and is not uploaded by H-Analyze.",
};

export function pageForProduct(product: string): PageDef | undefined {
  return PAGES.find((p) => p.product === product);
}

export interface Route {
  page: PageDef;
  filter: ActiveFilter | null;
  /** Visual key to scroll to and highlight. */
  focus: string | null;
}

const FOCUS = "focus";

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const page = path === ASK_PAGE.slug ? ASK_PAGE : path === WORKSPACE_PAGE.slug ? WORKSPACE_PAGE : (PAGES.find((p) => p.slug === path) ?? PAGES[0]);
  const params = new URLSearchParams(query);
  const first = [...params.entries()].find(([k]) => k !== FOCUS);
  const focus = params.get(FOCUS);
  return {
    page,
    filter: first ? { dimension: first[0], value: first[1] } : null,
    focus: focus && /^[a-z0-9_]+$/.test(focus) ? focus : null,
  };
}

export function hrefFor(slug: string, filter: ActiveFilter | null = null, focus: string | null = null): string {
  const params = new URLSearchParams();
  if (filter) params.set(filter.dimension, filter.value);
  if (focus) params.set(FOCUS, focus);
  const q = params.toString();
  return `#/${slug}${q ? `?${q}` : ""}`;
}

export type Go = (slug: string, filter?: ActiveFilter | null, focus?: string | null) => void;

export function useRoute(): [Route, Go] {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go: Go = (slug, filter = null, focus = null) => {
    const next = hrefFor(slug, filter, focus);
    if (window.location.hash !== next) window.location.hash = next;
    else setRoute(parseHash(next));
  };
  return [route, go];
}
