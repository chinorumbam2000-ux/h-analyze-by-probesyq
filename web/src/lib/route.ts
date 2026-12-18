// Hash routing (GitHub Pages has no server rewrites): #/<page>?<dimension>=<value>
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
    question: "How long do ED stays and lab results take, and where does the sample fall against demo targets?",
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

export interface Route {
  page: PageDef;
  filter: ActiveFilter | null;
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const page = PAGES.find((p) => p.slug === path) ?? PAGES[0];
  const params = new URLSearchParams(query);
  const first = [...params.entries()][0];
  return { page, filter: first ? { dimension: first[0], value: first[1] } : null };
}

export function hrefFor(slug: string, filter: ActiveFilter | null = null): string {
  const q = filter ? `?${new URLSearchParams({ [filter.dimension]: filter.value })}` : "";
  return `#/${slug}${q}`;
}

export function useRoute(): [Route, (slug: string, filter?: ActiveFilter | null) => void] {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = (slug: string, filter: ActiveFilter | null = null) => {
    const next = hrefFor(slug, filter);
    if (window.location.hash !== next) window.location.hash = next;
    else setRoute(parseHash(next));
  };
  return [route, go];
}
