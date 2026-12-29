import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CITY_DIR } from '../../core/load.ts';
import { distM } from '../../core/adapter.ts';

/** Where a plane stands at a gate: its name, where the nose wheel stops, and the way the plane points there. */
export type Stand = [name: string, lat: number, lon: number, hdg: number];
/** The city's own list (tools/bake/gates.py stands); none for a city without one. */
export function loadStands(file = join(CITY_DIR, 'stands.json')): Stand[] {
  if (!existsSync(file)) return [];
  try { return (JSON.parse(readFileSync(file, 'utf8')).stands as Stand[]).filter((s) => s.length === 4 && s.slice(1).every(Number.isFinite)); } catch (e) { console.error('stands:', e); return []; }
}
/** A plane says where its antenna is: this far behind the nose wheel, metres, give or take. */
const BEHIND = 4;
export interface Parked { id: string; lat: number; lon: number; hdg?: number; speed?: number }
/**
 * Which stand each plane is at. A position is good to ten or fifteen metres and stands are forty apart, so it is the nearest
 * one that the plane is on and points along. No two planes share a stand, and one that moves is at none.
 * `gate` is its name, or two, "A25 or A27", where the plane is as near to a free one beside it.
 */
export function atStands(planes: Parked[], stands: Stand[]): Map<string, { stand: Stand; gate: string }> {
  const pairs: { d: number; p: Parked; s: Stand }[] = [], best = new Map<string, { d: number; s: Stand }>(), taken = new Set<Stand>();
  for (const p of planes) {
    if ((p.speed ?? 0) > 0.8) continue;
    for (const s of stands) {
      if (Math.abs(p.lat - s[1]) > 0.0005 || distM(p.lat, p.lon, s[1], s[2]) > 45) continue;
      if (p.hdg != null && Math.abs(((p.hdg - s[3] + 540) % 360) - 180) > 40) continue;
      const k = Math.PI / 180, n = (p.lat - s[1]) * 111132, e = (p.lon - s[2]) * 111320 * Math.cos(s[1] * k), back = -(e * Math.sin(s[3] * k) + n * Math.cos(s[3] * k)), side = Math.abs(e * Math.cos(s[3] * k) - n * Math.sin(s[3] * k));
      if (side < 19 && back > -14 && back < 26) pairs.push({ d: Math.hypot(side, back - BEHIND), p, s });
    }
  }
  for (const { d, p, s } of pairs.sort((a, b) => a.d - b.d)) if (!best.has(p.id) && !taken.has(s)) { best.set(p.id, { d, s }); taken.add(s); }
  return new Map([...best].map(([id, { d, s }]) => {
    const or = pairs.find((q) => q.p.id === id && !taken.has(q.s) && q.s[0] && q.d < d + CLEAR);
    return [id, { stand: s, gate: or && s[0] ? `${s[0]} or ${or.s[0]}` : s[0] }];
  }));
}
/** How much nearer than the next one a stand has to be before it is named alone, metres. */
const CLEAR = 6;

/** Where planes that stand still are, evened out over the minutes they have stood: by a terminal each position heard is some metres off, and another way every time. */
export class Standing {
  private at = new Map<string, { lat: number; lon: number; n: number; t: number }>();
  see<P extends Parked>(p: P, now: number): P {
    const o = this.at.get(p.id);
    if ((p.speed ?? 0) > 0.8) { this.at.delete(p.id); return p; }
    if (!o || distM(o.lat, o.lon, p.lat, p.lon) > 45) { this.at.set(p.id, { lat: p.lat, lon: p.lon, n: 1, t: now }); return p; }
    o.n = Math.min(o.n + 1, 60); o.lat += (p.lat - o.lat) / o.n; o.lon += (p.lon - o.lon) / o.n; o.t = now;
    return { ...p, lat: o.lat, lon: o.lon };
  }
  tidy(now: number) { for (const [k, o] of this.at) if (now - o.t > 30 * 60e3) this.at.delete(k); }
}
