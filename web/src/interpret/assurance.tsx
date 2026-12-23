// The build's analytical assurance result, shared with every card. The "Calculation verified"
// indicator is shown only when this build's assurance suites passed AND the metric is one the
// suites cover (VERIFIED_METRICS).
import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import type { AnalyticalAssurance, Result } from "../data/types";
import { VERIFIED_METRICS } from "./contract";

const Ctx = createContext<AnalyticalAssurance | null>(null);

export function AssuranceProvider({ value, children }: { value: AnalyticalAssurance | null; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAssurance(): AnalyticalAssurance | null {
  return useContext(Ctx);
}

/** The statistic keys a result displays (workspace keys may be prefixed "metric.stat"). */
function shownMetrics(result: Result): string[] {
  return result.request.metrics.map((k) => k.split(".").pop()!);
}

/** True when every statistic the result displays is covered by a passed assurance run. */
export function isVerified(assurance: AnalyticalAssurance | null, result: Result | undefined): boolean {
  if (!assurance || assurance.status !== "passed" || !result) return false;
  const keys = shownMetrics(result);
  return keys.length > 0 && keys.every((k) => VERIFIED_METRICS.has(k));
}
