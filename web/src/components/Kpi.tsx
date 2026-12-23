import type { Result, Visual } from "../data/types";
import { STATUS_ICON, cellText, isWithheld, metricMeta, nText, resultsOf, targetName } from "../lib/present";

export function StatusChip({ status, label, threshold, name }: { status: string; label: string; threshold: number | null; name: string }) {
  return (
    <span className={`status-chip status-${status}`}>
      <span aria-hidden="true">{STATUS_ICON[status] ?? ""}</span> {label}
      {threshold !== null && <span className="text-secondary"> · {name} {threshold} min</span>}
    </span>
  );
}

function Tile({ result, label }: { result: Result; label?: string }) {
  const row = result.rows[0];
  if (!row) return null;
  const [primary, ...rest] = result.request.metrics;
  const pm = metricMeta(result, primary);
  const pc = row.values[primary];
  const t = row.target?.[primary];
  return (
    <div className="kpi-tile">
      <div className="text-xs font-medium text-secondary">{label ?? pm?.display_name}</div>
      <div className="kpi-value" data-testid="kpi-value">
        {cellText(pc)}
      </div>
      {label && <div className="text-xs text-secondary">{pm?.display_name}</div>}
      {t?.status && <StatusChip status={t.status} label={t.status_label ?? ""} threshold={t.threshold} name={targetName(t)} />}
      <dl className="kpi-secondary">
        {rest.map((m) => (
          <div key={m}>
            <dt>{metricMeta(result, m)?.display_name ?? m}</dt>
            <dd>{cellText(row.values[m])}</dd>
          </div>
        ))}
        {pm && pm.type !== "count" && !isWithheld(pc) && (
          <div>
            <dt>n</dt>
            <dd>{nText(pc)}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

export default function Kpi({ visual }: { visual: Visual }) {
  if (visual.series) {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        {visual.series.map((s) => (
          <Tile key={s.value} result={s.result} label={s.label} />
        ))}
      </div>
    );
  }
  const r = resultsOf(visual)[0];
  return r ? <Tile result={r} /> : null;
}
