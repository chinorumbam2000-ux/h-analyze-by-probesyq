// Table view of any governed result: the text alternative of every chart, and the form of
// table visuals. Cells are the snapshot's display strings.
import type { Result, Row, Visual } from "../data/types";
import { STATUS_ICON, cellText, dimLabel, isWithheld, nText, targetName } from "../lib/present";

function Cell({ row, m }: { row: Row; m: string }) {
  const c = row.values[m];
  const t = row.target?.[m];
  return (
    <td className={isWithheld(c) ? "cell-withheld" : "num"}>
      {cellText(c)}
      {t?.status && (
        <span className={`ml-1 status-text-${t.status}`} title={`${t.status_label} (${targetName(t)} ${t.threshold} min)`}>
          <span aria-hidden="true">{STATUS_ICON[t.status]}</span>
          <span className="sr-only"> {t.status_label}</span>
        </span>
      )}
    </td>
  );
}

/** The "no category" row (e.g. "Eligible (no exclusion)") when it counts nothing. */
function nullZero(row: Row, dims: string[]): boolean {
  const d = dims[dims.length - 1];
  const v = d ? row.dimensions[d]?.value : undefined;
  return (
    !!d && (v === null || v === undefined) &&
    Object.values(row.values).every((c) => c.status === "ok" && c.value === 0)
  );
}

function needsN(result: Result): boolean {
  return result.metrics.some((m) => m.type === "distribution") && !result.metrics.some((m) => m.type === "count");
}

export default function DataTable({ visual, caption }: { visual: Visual; caption?: string }) {
  const results: { label: string | null; result: Result }[] = visual.series
    ? visual.series.map((s) => ({ label: s.label, result: s.result }))
    : visual.result
      ? [{ label: null, result: visual.result }]
      : [];
  if (!results.length) return null;
  const first = results[0].result;
  const dims = first.request.dimensions ?? [];
  const metrics = first.metrics;
  const withN = needsN(first);
  const seriesHead = visual.series ? (visual.series[0].parameter === "pathway" ? "Pathway" : "Measure") : null;
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={`${visual.title} table`}>
      <table className="data-table">
        <caption className="sr-only">{caption ?? visual.question}</caption>
        <thead>
          <tr>
            {seriesHead && <th scope="col">{seriesHead}</th>}
            {first.dimensions.map((d) => (
              <th key={d.key} scope="col">
                {d.label}
              </th>
            ))}
            {metrics.map((m) => (
              <th key={m.key} scope="col" className="num">
                {m.display_name}
              </th>
            ))}
            {withN && (
              <th scope="col" className="num">
                n
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {results.flatMap(({ label, result }) =>
            result.rows.filter((row) => !nullZero(row, dims)).map((row, i) => (
              <tr key={`${label}-${i}`}>
                {seriesHead && <th scope="row">{label}</th>}
                {dims.map((d, j) =>
                  j === 0 && !seriesHead ? (
                    <th key={d} scope="row">
                      {dimLabel(row, d)}
                    </th>
                  ) : (
                    <td key={d}>{dimLabel(row, d)}</td>
                  ),
                )}
                {metrics.map((m) => (
                  <Cell key={m.key} row={row} m={m.key} />
                ))}
                {withN && <td className="num">{nText(row.values[metrics[0].key])}</td>}
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}
