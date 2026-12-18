import type { PageFilter } from "../data/types";
import type { ActiveFilter } from "../lib/filters";

export interface FilterBarProps {
  filters: PageFilter[];
  active: ActiveFilter | null;
  onChange: (f: ActiveFilter | null) => void;
  loading?: boolean;
}

export default function FilterBar({ filters, active, onChange, loading }: FilterBarProps) {
  if (!filters.length) {
    return (
      <p className="filter-empty" data-testid="filter-bar">
        Whole-sample views: this page has no filters. Calendar trends are unavailable because MIMIC dates are shifted.
      </p>
    );
  }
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
        <button type="button" className="btn-reset" onClick={() => onChange(null)} disabled={!active}>
          Reset filters
        </button>
      </div>
      <p className="filter-status" aria-live="polite">
        {activeLabel ? (
          <>
            Filtered to <strong>{activeLabel}</strong>
            {loading ? " (loading…)" : ""}. Each chart says whether it follows the filter.
          </>
        ) : (
          "No filter: all records."
        )}{" "}
        <span className="text-secondary">
          One filter at a time: combining filters would cut groups below the disclosure threshold. No date
          filters: MIMIC dates are shifted.
        </span>
      </p>
    </section>
  );
}
