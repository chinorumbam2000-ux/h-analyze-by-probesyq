// Page filter state and how each visual responds to it. The responses are decided by the
// export (filter_modes); the frontend only applies them.
import type { FilterMode, ProductPage, Result, SlicePage, Visual } from "../data/types";

export interface ActiveFilter {
  dimension: string;
  value: string;
}

export interface ResolvedVisual {
  visual: Visual;
  mode: FilterMode | null;
  reason: string | null;
  highlight: ActiveFilter | null;
}

export const MODE_BADGE: Record<FilterMode, string> = {
  sliced: "Filtered",
  highlight: "Highlighted",
  fixed: "All records",
  not_sliced: "All groups",
  not_applicable: "N/A for this filter",
};

export const MODE_HELP: Record<FilterMode, string> = {
  sliced: "Recomputed by the governed engine for the selected value.",
  highlight: "This chart already shows every group of the filter; the selected one is highlighted.",
  fixed: "Shown for all records.",
  not_sliced: "Two-dimensional view: it already shows every group, so it is not filtered.",
  not_applicable: "This filter does not apply to this measure.",
};

/** Snapshot path of the slice for a filter, or null when the page has no such value. */
export function slicePath(page: ProductPage, f: ActiveFilter | null): string | null {
  if (!f) return null;
  const pf = page.filters.find((x) => x.dimension === f.dimension);
  return pf?.values.find((v) => v.value === f.value)?.slice ?? null;
}

export function isValidFilter(page: ProductPage, f: ActiveFilter | null): boolean {
  return slicePath(page, f) !== null;
}

export function resolveVisual(visual: Visual, f: ActiveFilter | null, slice: SlicePage | null): ResolvedVisual {
  if (!f) return { visual, mode: null, reason: null, highlight: null };
  const fm = visual.filter_modes?.[f.dimension];
  const mode: FilterMode = fm?.mode ?? "not_applicable";
  const reason = fm?.reason ?? null;
  if (mode === "sliced") {
    const s = slice?.visuals[visual.key];
    if (s && slice?.filter.dimension === f.dimension && slice.filter.value === f.value) {
      return { visual: overlay(visual, s), mode, reason, highlight: null };
    }
    // Slice not loaded yet (or absent): show the base view and say so; never fake a value.
    return { visual, mode: "fixed", reason: "Loading the filtered view…", highlight: null };
  }
  if (mode === "highlight") return { visual, mode, reason, highlight: f };
  return { visual, mode, reason, highlight: null };
}

/** Slices carry only the re-computed parts of a result (rows, totals, filters, query id);
 *  metric metadata, definitions and limitations are the base result's. */
function overlay(base: Visual, s: { result?: Partial<Result>; series?: { value: string; result: Partial<Result> }[] }): Visual {
  if (s.result && base.result) return { ...base, result: { ...base.result, ...s.result } as Result };
  if (s.series && base.series) {
    return {
      ...base,
      series: base.series.map((bs) => {
        const ss = s.series!.find((x) => x.value === bs.value);
        return ss ? { ...bs, result: { ...bs.result, ...ss.result } as Result } : bs;
      }),
    };
  }
  return base;
}

/** Whether a click on a category of this visual can drive the page filter (cross-filter). */
export function crossFilterDimension(page: ProductPage, visual: Visual): string | null {
  const dims = (visual.series ? visual.series[0]?.result : visual.result)?.request.dimensions ?? [];
  const d = dims[0];
  if (!d || !page.filters.some((pf) => pf.dimension === d)) return null;
  return d;
}
