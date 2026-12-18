import { describe, expect, it } from "vitest";
import type { ProductPage, SlicePage } from "../../src/data/types";
import { crossFilterDimension, resolveVisual, slicePath } from "../../src/lib/filters";
import { hrefFor, parseHash } from "../../src/lib/route";
import { acuityResult, acuityVisual } from "./fixtures";

const page: ProductPage = {
  product: "ed_flow",
  title: "ED Flow",
  purpose: "",
  audience: "public",
  filters: [
    { dimension: "acuity", label: "Acuity", description: "", values: [{ value: "ESI_2", label: "ESI 2", slice: "products/ed_flow/acuity/1.json" }] },
    { dimension: "shift", label: "Shift", description: "", values: [{ value: "DAY", label: "Day", slice: "products/ed_flow/shift/0.json" }] },
  ],
  visuals: [],
};

describe("filters", () => {
  it("maps a filter to its pre-generated slice and rejects unknown values", () => {
    expect(slicePath(page, { dimension: "acuity", value: "ESI_2" })).toBe("products/ed_flow/acuity/1.json");
    expect(slicePath(page, { dimension: "acuity", value: "ESI_9" })).toBeNull();
    expect(slicePath(page, { dimension: "month", value: "2150-01" })).toBeNull();
  });

  it("applies the export's mode for each visual", () => {
    const v = acuityVisual();
    expect(resolveVisual(v, null, null).mode).toBeNull();
    const h = resolveVisual(v, { dimension: "acuity", value: "ESI_2" }, null);
    expect(h.mode).toBe("highlight");
    expect(h.highlight).toEqual({ dimension: "acuity", value: "ESI_2" });
    const f = resolveVisual(v, { dimension: "shift", value: "DAY" }, null);
    expect(f.mode).toBe("fixed");
    expect(f.reason).toBe("Too few stays.");
    expect(resolveVisual(v, { dimension: "disposition", value: "HOME" }, null).mode).toBe("not_applicable");
  });

  it("swaps in the sliced result only when the slice matches the filter", () => {
    const v = acuityVisual({ filter_modes: { shift: { mode: "sliced", reason: null } } });
    const sliced = acuityResult();
    sliced.query_id = "q_sliced";
    const slice: SlicePage = { product: "ed_flow", filter: { dimension: "shift", value: "DAY", label: "Day" }, visuals: { ed_los_by_acuity: { result: sliced } } };
    expect(resolveVisual(v, { dimension: "shift", value: "DAY" }, slice).visual.result?.query_id).toBe("q_sliced");
    const stale = resolveVisual(v, { dimension: "shift", value: "NIGHT" }, slice);
    expect(stale.visual.result?.query_id).toBe("q_test");
    expect(stale.mode).toBe("fixed");
  });

  it("cross-filters only on dimensions the page can filter", () => {
    expect(crossFilterDimension(page, acuityVisual())).toBe("acuity");
    const r = acuityResult();
    r.request.dimensions = ["care_unit"];
    expect(crossFilterDimension(page, acuityVisual({ result: r }))).toBeNull();
  });

  it("round-trips routes with one filter", () => {
    expect(hrefFor("ed-flow", { dimension: "acuity", value: "ESI_2" })).toBe("#/ed-flow?acuity=ESI_2");
    const r = parseHash("#/ed-flow?acuity=ESI_2");
    expect(r.page.product).toBe("ed_flow");
    expect(r.filter).toEqual({ dimension: "acuity", value: "ESI_2" });
    expect(parseHash("#/nope").page.slug).toBe("overview");
  });
});
