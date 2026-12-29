import type { AdapterContext } from '../../../../server/src/core/adapter.ts';
import { inBounds } from '../../../../shared/model.ts';

/** What the two street work feeds share: asking an ArcGIS map service for named fields only, and turning its shapes into the map's. */
export interface Row { a: Record<string, any>; at: [number, number]; lines?: [number, number][][]; ring?: [number, number][] }

/** The place halfway along a line, so a marker stands on the street and not beside a bend in it. */
export function middle(l: [number, number][]): [number, number] {
  const k = Math.cos((l[0][0] * Math.PI) / 180), d = l.slice(1).map((q, i) => Math.hypot(q[0] - l[i][0], (q[1] - l[i][1]) * k)); let left = d.reduce((s, x) => s + x, 0) / 2;
  for (let i = 0; i < d.length; i++) { if (left <= d[i] && d[i] > 0) { const f = left / d[i]; return [l[i][0] + (l[i + 1][0] - l[i][0]) * f, l[i][1] + (l[i + 1][1] - l[i][1]) * f]; } left -= d[i]; }
  return l[0];
}
const good = (q: any) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]);
const flip = (l: any): [number, number][] => (Array.isArray(l) ? l.filter(good).map((q: number[]) => [q[1], q[0]]) : []);

/** The rows of one answer that have a place on the map. An answer that is not a list of features is a fault, not an empty list. */
export function rowsOf(d: any): Row[] {
  if (!Array.isArray(d?.features)) throw new Error('unexpected answer' + (d?.error?.message ? ': ' + String(d.error.message).slice(0, 100) : ''));
  const out: Row[] = [];
  for (const f of d.features) {
    const g = f?.geometry, a = f?.attributes; if (!a || !g) continue; let r: Row | undefined;
    if (good([g.x, g.y])) r = { a, at: [g.y, g.x] };
    else if (Array.isArray(g.paths)) { const lines = g.paths.map(flip).filter((l: any[]) => l.length > 1); if (lines.length) r = { a, lines, at: middle(lines.reduce((b: any, l: any) => (l.length > b.length ? l : b))) }; }
    else if (Array.isArray(g.rings)) { const ring = flip(g.rings[0]); if (ring.length > 2) r = { a, ring, at: middle(ring) }; }
    if (r && inBounds(r.at[0], r.at[1])) out.push(r);
  }
  return out;
}

/** Every row of a layer that fits `where`, a page at a time. `id` is its row number: a server pages only through a sorted list, and may sort only by a field it is asked for. */
export async function layerRows(ctx: Pick<AdapterContext, 'json'>, layer: string, fields: string[], where: string, id: string): Promise<Row[]> {
  const out: Row[] = [];
  for (let page = 0, got = 0; page < 6; page++) {
    const q = new URLSearchParams({ where, outFields: [...new Set([...fields, id])].join(), orderByFields: id, outSR: '4326', geometryPrecision: '5', maxAllowableOffset: '0.00002', resultOffset: String(got), f: 'json' });
    const d = await ctx.json(`${layer}/query?${q}`, { timeoutMs: 30e3 }); out.push(...rowsOf(d)); got += d.features.length;
    if (!d.exceededTransferLimit || !d.features.length) break;
  }
  return out;
}
/** How a row's shape goes into an event. */
export const shape = (r: Row) => (r.lines ? (r.lines.length === 1 ? { path: r.lines[0] } : { paths: r.lines }) : r.ring ? { polygon: r.ring } : {});
