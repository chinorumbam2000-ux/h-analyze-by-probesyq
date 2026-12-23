import { describe, expect, it } from "vitest";
import { cellText, groupPhrase, noDataNote, nText, plottedMetrics, supportMetric } from "../../src/lib/present";
import { acuityResult, ok, withheld } from "./fixtures";

describe("cell presentation", () => {
  it("uses the governed display string and one withheld label", () => {
    expect(cellText(ok(358, "358.0 min"))).toBe("358.0 min");
    expect(cellText(withheld())).toBe("Suppressed");
    expect(cellText({ value: null, n: 0, status: "no_data", display: "-" })).toBe("–");
    expect(cellText({ value: null, n: 12, status: "withheld_below_display_min_n", display: "-" })).toBe("n too small");
  });
  it("never prints a number for a withheld n", () => {
    expect(nText(withheld())).toBe("Suppressed");
    expect(nText(ok(1234, "1,234"))).toBe("1,234");
  });
  it("plots metrics of one unit and keeps the count for n", () => {
    const r = acuityResult();
    expect(plottedMetrics(r).map((m) => m.key)).toEqual(["tat_median_minutes"]);
    expect(supportMetric(r)?.key).toBe("tat_eligible_volume");
  });
});

describe("status notes", () => {
  it("names one or several groups with their dimension, in plain language", () => {
    expect(groupPhrase(["Not recorded"], "Lab priority")).toBe("the “Not recorded” lab priority group");
    expect(groupPhrase(["A", "B", "C"], "Lab category")).toBe("the “A”, “B” and “C” lab category groups");
    expect(groupPhrase(["X"], "ED disposition")).toBe("the “X” ED disposition group");
    expect(groupPhrase(["X"], null)).toBe("the “X” group");
  });
  it("writes no note when every category has records", () => {
    expect(noDataNote([], "Lab priority")).toBeNull();
    expect(noDataNote(["Blood Gas"], "Lab category")).toBe("Not drawn: no eligible records were available for the “Blood Gas” lab category group.");
  });
});
