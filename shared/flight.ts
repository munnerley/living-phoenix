/**
 * Rough flight times from distance and speed, for flights whose timetable no open source gives. An airliner's last 90 km are
 * flown slower and not in a straight line; before that it cruises. The answers are estimates and are shown as such.
 */
const LAST = 90e3, FINAL = 75, JET = 225, PROP = 125;
/** Time left to landing, ms, for something `dist` metres out at `gs` metres a second. */
export function timeLeft(dist: number, gs: number, prop = false): number {
  const cruise = Math.max(gs, prop ? PROP : JET), near = Math.min(dist, LAST), v = dist > LAST ? (cruise + FINAL) / 2 : (Math.max(gs, FINAL) + FINAL) / 2;
  return (Math.max(0, dist - LAST) / cruise + (near * (dist > 15e3 ? 1.2 : 1)) / v) * 1000;
}
/** How long the whole flight takes from runway to runway, ms: a slow climb, the cruise, and the way in. */
export const flightTime = (dist: number, prop = false) => 5 * 60e3 + timeLeft(dist, 0, prop);
/** An estimate is no better than some minutes, so it is given to the nearest five, or ten when it is hours away. */
export const roundTime = (t: number, now: number) => { const step = (Math.abs(t - now) > 2 * 3600e3 ? 10 : 5) * 60e3; return Math.round(t / step) * step; };
