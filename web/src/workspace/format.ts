// Display strings for workspace results, matching the published snapshot's conventions
// ("1,746.0 min", "17.3%", "9,202").

export function fmtCount(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

export function fmtMinutes(v: number): string {
  return `${v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} min`;
}

export function fmtShare(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

export function fmtDuration(minutes: number): string {
  if (minutes < 120) return fmtMinutes(minutes);
  const h = minutes / 60;
  return `${fmtMinutes(minutes)} (${h.toLocaleString("en-US", { maximumFractionDigits: 1 })} h)`;
}

export function fmtDateTime(ms: number | null): string {
  if (ms === null) return "–";
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${fmtCount(n)} ${n === 1 ? one : many}`;
}
