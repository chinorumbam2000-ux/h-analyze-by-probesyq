import { describe, expect, it } from "vitest";
import { buildChart } from "../../src/charts/options";
import { acuityVisual, registry } from "./fixtures";

const ctx = { tokens: registry.design_tokens, registry };

describe("chart options", () => {
  it("plots snapshot values unchanged and withholds without a number", () => {
    const built = buildChart(acuityVisual(), ctx)!;
    const bars = built.option.series[0].data;
    expect(bars.map((d: { value: number | null }) => d.value)).toEqual([358, 400.2, 0, 0]);
    // Withheld bars are transparent placeholders labelled "Suppressed": no hidden value.
    expect(bars[2].itemStyle.color).toBe("transparent");
    expect(bars[2].label.formatter).toBe("Suppressed");
    expect(JSON.stringify(bars[2])).not.toMatch(/"value":(?!0)\d/);
    expect(built.footnotes.join(" ")).toContain("2 groups withheld");
  });

  it("tooltips carry category, metric, value, n, target status and a note", () => {
    const tip = buildChart(acuityVisual(), ctx)!.option.series[0].data[0].tip as string;
    for (const s of ["ESI 2", "Median TAT", "358.0 min", "n = 97", "Within target", "Demo target 360 min", "eligible workflows"]) {
      expect(tip).toContain(s);
    }
    const withheldTip = buildChart(acuityVisual(), ctx)!.option.series[0].data[2].tip as string;
    expect(withheldTip).toContain("n = Suppressed");
    expect(withheldTip).not.toMatch(/n = \d/);
  });

  it("draws the demo target from the snapshot threshold", () => {
    const s = buildChart(acuityVisual(), ctx)!.option.series[0];
    expect(s.markLine.data).toEqual([{ yAxis: 360 }]);
    expect(s.markLine.label.formatter).toBe("Demo target 360 min");
  });

  it("highlights the filtered category instead of recomputing", () => {
    const built = buildChart(acuityVisual(), { ...ctx, highlight: { dimension: "acuity", value: "ESI_3" } })!;
    const ops = built.option.series[0].data.slice(0, 2).map((d: { itemStyle: { opacity: number } }) => d.itemStyle.opacity);
    expect(ops).toEqual([0.3, 1]);
    expect(built.categories).toEqual({ dimension: "acuity", values: ["ESI_2", "ESI_3", "ESI_4", "NOT_RECORDED"] });
  });

  it("returns no chart for HTML visuals", () => {
    expect(buildChart(acuityVisual({ visual: "kpi" }), ctx)).toBeNull();
    expect(buildChart(acuityVisual({ visual: "table" }), ctx)).toBeNull();
  });
});
