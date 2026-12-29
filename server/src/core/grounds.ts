import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CITY_DIR } from './load.ts';
import { outline, within, type Ground } from '../../../shared/ground.ts';

type Placed = Ground & { out: [number, number][][]; box: [number, number, number, number] };
const CELL = 0.02, plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The parks and golf courses of the city, by place and by name. */
export class Grounds {
  private all: Placed[] = []; private cells = new Map<string, Placed[]>();
  constructor(list: unknown) {
    for (const g of Array.isArray(list) ? (list as Ground[]) : []) {
      if (!g || typeof g.n !== 'string' || !Array.isArray(g.r) || !Array.isArray(g.f)) continue; const out = outline(g).filter((r) => r.length > 2 && r.every((p) => p.every(Number.isFinite))); if (!out.length) continue;
      const X = out.flatMap((r) => r.map((p) => p[0])), Y = out.flatMap((r) => r.map((p) => p[1])), p: Placed = { ...g, out, box: [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)] }; this.all.push(p);
      for (let x = Math.floor(p.box[0] / CELL); x <= Math.floor(p.box[2] / CELL); x++) for (let y = Math.floor(p.box[1] / CELL); y <= Math.floor(p.box[3] / CELL); y++) { const k = `${x},${y}`, c = this.cells.get(k); if (c) c.push(p); else this.cells.set(k, [p]); }
    }
  }
  get size() { return this.all.length; }
  /** The ground at a place: the smallest, where one lies within another, and the name of the one around it. */
  at(lat: number, lon: number): (Ground & { in?: string }) | null {
    const l = (this.cells.get(`${Math.floor(lon / CELL)},${Math.floor(lat / CELL)}`) ?? []).filter((g) => lon >= g.box[0] && lon <= g.box[2] && lat >= g.box[1] && lat <= g.box[3] && g.out.some((r) => within(r, lon, lat))).sort((a, b) => a.a - b.a);
    return l[0] ? told(l[0], l.find((g) => g.n !== l[0]!.n)?.n) : null;
  }
  /** The ground of this name nearest to a place, if one is within 3 km. */
  named(name: string, lat: number, lon: number): Ground | null {
    const n = plain(name); let best: Placed | null = null, least = 3; if (!n) return null;
    for (const g of this.all) { if (plain(g.n) !== n) continue; const d = Math.hypot((Math.max(g.box[0] - lon, 0, lon - g.box[2])) * 111.3 * Math.cos((lat * Math.PI) / 180), Math.max(g.box[1] - lat, 0, lat - g.box[3]) * 111); if (d < least) { least = d; best = g; } }
    return best && told(best);
  }
}
const told = ({ out: _o, box: _b, ...g }: Placed, around?: string) => (around ? { ...g, in: around } : g);
/** The city's own list; null for a city without one. */
export function loadGrounds(file = join(CITY_DIR, 'grounds.json')): Grounds | null {
  if (!existsSync(file)) return null;
  try { const g = new Grounds(JSON.parse(readFileSync(file, 'utf8')).grounds); return g.size ? g : null; } catch (e) { console.error('grounds:', e); return null; }
}
