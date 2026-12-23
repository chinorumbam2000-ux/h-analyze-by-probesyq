// Page filters: one compact row of selects, the active filter as a removable chip, and a single
// page-level hint (instead of one under every clickable chart). Pages without filters show none.
// One filter at a time (combining filters would cut groups below the disclosure threshold) and no
// date filters (MIMIC dates are shifted): both are explained in About & technical proof.
import { useId } from "react";
import type { PageFilter } from "../data/types";
import type { ActiveFilter } from "../lib/filters";

export interface FilterBarProps {
  filters: PageFilter[];
  active: ActiveFilter | null;
  onChange: (f: ActiveFilter | null) => void;
  loading?: boolean;
}

/** "Priority: STAT ×" — the active filter, cleared by its own button. */
export function FilterChip({ label, onClear, loading }: { label: string; onClear: () => void; loading?: boolean }) {
  const id = useId();
  return (
    <span className="filter-chip" data-testid="filter-chip">
      <span id={id}>
        {label}
        {loading ? " (loading…)" : ""}
      </span>
      <button type="button" onClick={onClear} aria-label="Clear filter" aria-describedby={id}>
        <span aria-hidden="true">×</span>
      </button>
    </span>
  );
}

export const FILTER_TIP = "Tip: Select a chart category to filter compatible visuals.";

export default function FilterBar({ filters, active, onChange, loading }: FilterBarProps) {
  if (!filters.length) return null;
  const activeLabel = (() => {
    if (!active) return null;
    const pf = filters.find((f) => f.dimension === active.dimension);
    const v = pf?.values.find((x) => x.value === active.value);
    return pf && v ? `${pf.label}: ${v.label}` : null;
  })();
  return (
    <section className="filter-bar" aria-label="Page filters" data-testid="filter-bar">
      <div className="filter-row">
        {filters.map((f) => {
          const id = `filter-${f.dimension}`;
          const value = active?.dimension === f.dimension ? active.value : "";
          return (
            <div key={f.dimension} className="filter-field">
              <label htmlFor={id}>{f.label}</label>
              <select
                id={id}
                value={value}
                title={f.description}
                onChange={(e) => onChange(e.target.value ? { dimension: f.dimension, value: e.target.value } : null)}
              >
                <option value="">All</option>
                {f.values.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
        <p className="filter-status" aria-live="polite">
          {activeLabel ? <FilterChip label={activeLabel} onClear={() => onChange(null)} loading={loading} /> : <span className="filter-tip">{FILTER_TIP}</span>}
        </p>
      </div>
    </section>
  );
}
