/** What the server and the page agree on about a river gauge. */
export interface Flow {
  /** discharge in cubic feet a second, as the gauge reported it */ cfs: number;
  /** when the gauge took it (epoch ms) */ t: number;
  /** the last 24 hours, oldest first: [epoch seconds, cfs] */ hist: [number, number][];
}
export type Trend = 'rising' | 'falling' | 'steady';

/** Gauges measure every 15 minutes and report about once an hour, so a reading an hour old is a fresh one. */
export const STALE_MS = 2 * 3600e3;
export const isStale = (t: number, now: number) => !(now - t <= STALE_MS);

/** hours the trend speaks of */
export const TREND_HOURS = 6;
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** more than a gauge wanders by itself */
const differs = (was: number, is: number) => Math.abs(is - was) >= Math.max(2, 0.03 * was);
/** the middle reading of an hour, counted back from the newest one */
const hour = (hist: Flow['hist'], ago: number) => { const end = hist.at(-1)?.[0] ?? 0, v = hist.filter(([t]) => t <= end - ago * 3600 && t >= end - (ago + 1) * 3600).map(([, q]) => q); return v.length < 2 ? null : median(v); };
/** The flow the trend is measured from, six hours before the newest reading. */
export const before = (hist: Flow['hist']) => hour(hist, TREND_HOURS);
/**
 * Which way the flow went over the six hours before the newest reading: the middle of the last hour against the middle
 * of the hour six hours earlier, so one odd reading does not count. A change under 3%, or under 2 cfs, is steady: a gauge
 * in a trickle steps by half a cfs on its own. Null when either hour is missing.
 */
export function trend(hist: Flow['hist']): Trend | null {
  const was = before(hist), is = hour(hist, 0); if (was === null || is === null) return null;
  return differs(was, is) ? (is > was ? 'rising' : 'falling') : 'steady';
}
/** The flow a day before the newest reading, when it was clearly different: a river that falls a little each hour is steady over six hours, and not over a day. */
export function dayAgo(hist: Flow['hist']): number | null {
  const end = hist.at(-1)?.[0] ?? 0, v = hist.filter(([t]) => t <= end - 22.5 * 3600).map(([, q]) => q), is = hour(hist, 0); if (v.length < 2 || is === null) return null;
  const was = median(v); return differs(was, is) ? was : null;
}

/** How densely to draw particles on a river, 0 to 1, from its measured flow. Null where nothing is measured. The scale is
 * logarithmic, since the same river carries 5 cfs in winter and over 1,000 in summer. It is a picture, not a quantity. */
export function density(cfs: number | null | undefined): number | null {
  return typeof cfs === 'number' && Number.isFinite(cfs) ? Math.min(1, Math.log10(1 + Math.max(0, cfs)) / Math.log10(3001)) : null;
}

/** A gauge's flow as it stood at some moment, for a visitor looking at the past: the last reading before it. Null when the kept history does not reach. */
export function asOf(f: Flow | undefined, now: number): Flow | null {
  if (!f || f.t <= now) return f ?? null;
  const hist = f.hist.filter(([t]) => t * 1000 <= now), last = hist.at(-1); return last ? { cfs: last[1], t: last[0] * 1000, hist } : null;
}
