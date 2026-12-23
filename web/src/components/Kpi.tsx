// Headline figure: one large value, its target status when it has one, and at most one line of
// supporting context. The card title names the figure; the eligible volume is shown as its n.
import type { Result, Visual } from "../data/types";
import { STATUS_ICON, cellText, isWithheld, metricMeta, nText, resultsOf, targetName } from "../lib/present";

export function StatusChip({ status, label, threshold, name }: { status: string; label: string; threshold: number | null; name: string }) {
  return (
    <p className="kpi-status">
      <span className={`status-chip status-${status}`}>
        <span aria-hidden="true">{STATUS_ICON[status] ?? ""}</span> {label}
      </span>
      {threshold !== null && (
        <span className="text-secondary">
          {name[0].toUpperCase() + name.slice(1)} {threshold} min
        </span>
      )}
    </p>
  );
}

/** Under a turnaround figure the eligible volume is the n, shown last. */
const NOT_IN_CONTEXT = new Set(["tat_eligible_volume"]);
const contextLabel = (key: string, name: string, value: string) => (key === "tat_within_target_rate" ? `${value} within target` : `${name.replace(/ TAT$/, "")} ${value}`);

function Tile({ result, label }: { result: Result; label?: string }) {
  const row = result.rows[0];
  if (!row) return null;
  const [primary, ...rest] = result.request.metrics;
  const pm = metricMeta(result, primary);
  const pc = row.values[primary];
  const t = row.target?.[primary];
  const isCount = pm?.type === "count";
  const context = [
    ...rest
      .filter((m) => isCount || !NOT_IN_CONTEXT.has(m))
      .map((m) => contextLabel(m, metricMeta(result, m)?.display_name ?? m, cellText(row.values[m]))),
    ...(pm && !isCount && !isWithheld(pc) ? [`n = ${nText(pc)}`] : []),
  ];
  return (
    <div className="kpi-tile">
      {label && <div className="kpi-series-label">{label}</div>}
      <div className="kpi-value" data-testid="kpi-value">
        {cellText(pc)}
      </div>
      {t?.status && <StatusChip status={t.status} label={t.status_label ?? ""} threshold={t.threshold} name={targetName(t)} />}
      {context.length > 0 && <p className="kpi-context">{context.join(" · ")}</p>}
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
