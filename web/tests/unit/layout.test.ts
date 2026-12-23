// Presentation layout (web/src/lib/layout.ts): page composition must not lose analytical capability.
// Every published visual is placed (section, alternate view, panel or "More detail") or explicitly
// omitted with the reason, and every Ask H-Analyze deep link resolves to a card the page shows.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { AskRegistry } from "../../src/ask/types";
import type { ProductPage } from "../../src/data/types";
import { LAYOUT, accountedKeys, resolveFocus } from "../../src/lib/layout";
import { PAGES } from "../../src/lib/route";

const root = resolve(process.cwd(), "public/data");
const has = existsSync(resolve(root, "manifest.json")) && existsSync(resolve(root, "ask/registry.json"));
const read = <T,>(p: string): T => JSON.parse(readFileSync(resolve(root, p), "utf-8")) as T;

describe("layout definition", () => {
  it("covers every dashboard page", () => {
    expect(Object.keys(LAYOUT).sort()).toEqual(PAGES.map((p) => p.product).sort());
  });

  it("places each visual once, labels every toggle and never both places and omits a visual", () => {
    for (const [product, layout] of Object.entries(LAYOUT)) {
      const { placed, omitted } = accountedKeys(layout);
      expect(new Set(placed).size, product).toBe(placed.length);
      expect(placed.filter((k) => omitted.includes(k)), product).toEqual([]);
      for (const s of layout.sections) {
        for (const c of s.cards) if (c.views.length > 1 && !c.panel) expect(c.labels?.length, `${product}/${c.id}`).toBe(c.views.length);
      }
      for (const [k, to] of Object.entries(layout.aliases ?? {})) {
        expect(omitted, `${product}: alias ${k} is for an omitted visual`).toContain(k);
        expect(resolveFocus(layout, to), `${product}: alias ${k} -> ${to}`).not.toBeNull();
      }
    }
  });

  it("keeps every page within the density budget", () => {
    // Visible cards (KPIs, charts and panels outside "More detail").
    const visible = (p: string) => LAYOUT[p].sections.reduce((n, s) => n + s.cards.length, 0);
    expect(visible("executive_overview")).toBeLessThanOrEqual(9);
    expect(visible("ed_flow")).toBeLessThanOrEqual(7);
    expect(visible("lab_performance")).toBeLessThanOrEqual(10);
    expect(visible("workflow_bottlenecks")).toBeLessThanOrEqual(4);
    expect(visible("data_quality")).toBeLessThanOrEqual(7);
  });

  it("opens alternates and More detail for deep links", () => {
    expect(resolveFocus(LAYOUT.lab_performance, "lab_first_box_by_priority")).toEqual({
      target: "lab_first_box_by_priority",
      card: "lab_first_distribution",
      view: 1,
      inDetail: false,
    });
    expect(resolveFocus(LAYOUT.lab_performance, "lab_specimen_context")?.inDetail).toBe(true);
    expect(resolveFocus(LAYOUT.workflow_bottlenecks, "complete_paths")?.target).toBe("ed_stage_mean");
    expect(resolveFocus(LAYOUT.data_quality, "kpi_tests")?.target).toBe("health_summary");
    expect(resolveFocus(LAYOUT.data_quality, "finding_ed_flags")?.target).toBe("source_findings");
    expect(resolveFocus(LAYOUT.ed_flow, "no_such_visual")).toBeNull();
  });
});

describe.skipIf(!has)("layout against the published snapshot", () => {
  it("accounts for every published visual and names no visual that is not published", () => {
    for (const product of Object.keys(LAYOUT)) {
      const keys = read<ProductPage>(`products/${product}.json`).visuals.map((v) => v.key);
      const { placed, omitted } = accountedKeys(LAYOUT[product]);
      expect([...placed, ...omitted].sort(), product).toEqual([...keys].sort());
    }
  });

  it("resolves every Ask H-Analyze dashboard deep link to a card on its page", () => {
    const reg = read<AskRegistry>("ask/registry.json");
    const links = reg.intents.flatMap((i) => (i.dashboard && i.dashboard !== "none" ? [i.dashboard] : []));
    expect(links.length).toBeGreaterThan(30);
    for (const d of links) {
      expect(LAYOUT[d.product], d.product).toBeDefined();
      expect(resolveFocus(LAYOUT[d.product], d.visual), `${d.product}/${d.visual}`).not.toBeNull();
    }
  });
});
