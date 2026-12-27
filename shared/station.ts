import type { SourceHealth } from './model.ts';

/** What a weather station reported, as the server and the page agree on it. Whatever the station left out is left out here too: never zero, never the reading before. */
export interface StationObs {
  tempC?: number;
  /** relative, in percent */ humidity?: number;
  windMps?: number;
  /** degrees the wind comes from; "variable" when the station says so */ windDir?: number | 'variable';
  gustMps?: number;
  visibilityM?: number;
  /** the sky in the words of the service, "Mostly Clear" */ sky?: string;
}

/** Stations send a full report once an hour, and it can take a quarter of an hour to arrive: two hours without a new one means at least one was missed. */
export const OLD_MS = 2 * 3600e3;

/** current; old: the service answers, but the station has gone quiet; outage: the service itself does not answer; none: nothing to show. */
export type ReadingState = 'current' | 'old' | 'outage' | 'none';
type Health = Pick<SourceHealth, 'state' | 'failures'>;

/** Whether a feed has stopped answering. One missed request is not an outage: it is tried again within minutes. */
export const isOut = (h: Health | undefined) => h?.state === 'error' || (h?.state === 'stale' && h.failures !== 1);

/** What to call a reading taken at `t`. It goes by when the reading was taken, not by when it was downloaded. */
export function readingState(t: number | undefined, health: Health | undefined, now: number): ReadingState {
  if (isOut(health)) return 'outage';
  return t === undefined ? 'none' : now - t > OLD_MS ? 'old' : 'current';
}

/** The nearest of some places, and how far it is in metres. */
export function nearest<T extends { lat: number; lon: number }>(all: Iterable<T>, lat: number, lon: number): { of: T; m: number } | null {
  let best: { of: T; m: number } | null = null; const k = Math.PI / 180;
  for (const p of all) { const m = Math.hypot((p.lon - lon) * k * Math.cos(((p.lat + lat) / 2) * k), (p.lat - lat) * k) * 6371008.8; if (!best || m < best.m) best = { of: p, m }; }
  return best;
}
