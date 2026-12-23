// Stage visual: one pathway as a 100% bar of stage shares. Widths are the snapshot's
// stage_share_of_path_time values (time-weighted shares computed by the engine).
import type { Cell, DesignTokens, Visual } from "../data/types";
import { categorical, cellText, dimLabel, hasValue, resultsOf } from "../lib/present";

/** `paths` supplies the complete-path n when this view does not carry it (the total view of a pathway card). */
export default function StageBar({ visual, tokens, paths: pathsFrom }: { visual: Visual; tokens: DesignTokens; paths?: Cell }) {
  const r = resultsOf(visual)[0];
  if (!r) return null;
  const d = r.request.dimensions![0];
  const time = r.request.metrics.find((m) => m !== "stage_share_of_path_time" && m !== "complete_path_volume")!;
  const timeMeta = r.metrics.find((m) => m.key === time);
  const paths = r.rows[0]?.values.complete_path_volume ?? pathsFrom;
  return (
    <figure className="m-0">
      <div className="stage-bar" role="img" aria-label={`${visual.title}: ${r.rows.map((row) => `${dimLabel(row, d)} ${cellText(row.values.stage_share_of_path_time)}`).join(", ")}`}>
        {r.rows.map((row, i) => {
          const share = row.values.stage_share_of_path_time;
          if (!hasValue(share)) return null;
          return (
            <div
              key={i}
              className="stage-seg"
              style={{ flexGrow: share.value, flexBasis: 0, background: categorical(tokens, i) }}
              title={`${dimLabel(row, d)}: ${cellText(share)}`}
            >
              <span>{cellText(share)}</span>
            </div>
          );
        })}
      </div>
      <ol className="stage-legend">
        {r.rows.map((row, i) => (
          <li key={i}>
            <span className="swatch" style={{ background: categorical(tokens, i) }} aria-hidden="true" />
            <span className="font-medium">
              {i + 1}. {dimLabel(row, d)}
            </span>
            <span className="text-secondary">
              {timeMeta?.display_name}: {cellText(row.values[time])} · share {cellText(row.values.stage_share_of_path_time)}
            </span>
          </li>
        ))}
      </ol>
      {paths && <figcaption className="text-xs text-secondary">Complete paths: {cellText(paths)}</figcaption>}
    </figure>
  );
}
