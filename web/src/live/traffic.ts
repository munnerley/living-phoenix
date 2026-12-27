import type { City } from '../../../shared/city.ts';

/**
 * The part of an average day's traffic that passes in one hour at this time, from the city's hourly pattern: `hour` counts from
 * midnight (17.5 is half past five), `day` from Sunday. Each figure of the pattern belongs to the middle of its hour, and
 * between two the share goes evenly from one to the other. At the change of a kind of day it goes over in the same way.
 */
export function dayShare(t: NonNullable<City['traffic']>, hour: number, day: number): number {
  const at = (h: number) => { const d = (day + Math.floor(h / 24) + 7) % 7, off = d === 0 || d === 6; return (off ? t.weekend : t.weekday)[((h % 24) + 24) % 24]! * t.days[off ? 1 : 0]; };
  const h = hour - 0.5, i = Math.floor(h); return at(i) + (at(i + 1) - at(i)) * (h - i);
}
