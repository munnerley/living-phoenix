import { toLat, toLon } from '../shared/geo.ts';

/**
 * Invented traffic in the form of TomTom's flow tiles, for the tests and for tools/sample-traffic.ts, which serves it.
 * It is here and not in tools/ because the image is built, and its types checked, without that folder.
 */
export interface Feature { /** x, z, x, z in metres of the city's frame */ p: number[]; tags: Record<string, string | number | boolean> }
const varint = (n: number, out: number[]) => { while (n > 127) { out.push((n % 128) + 128); n = Math.floor(n / 128); } out.push(n); };
const field = (f: number, body: number[] | Uint8Array, out: number[]) => { varint(f * 8 + 2, out); varint(body.length, out); for (const b of body) out.push(b); };
const zig = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n);
/** Lines as a Mapbox vector tile with one layer, "Traffic flow". */
export function encode(features: Feature[], z: number, x: number, y: number, name = 'Traffic flow', ext = 4096): Uint8Array {
  const n = 2 ** z, keys: string[] = [], vals: (string | number | boolean)[] = [], layer: number[] = [], id = <T>(l: T[], v: T) => { let i = l.indexOf(v); if (i < 0) i = l.push(v) - 1; return i; };
  const X = (m: number) => Math.round((((toLon(m) + 180) / 360) * n - x) * ext), Y = (m: number) => Math.round((((1 - Math.asinh(Math.tan((toLat(m) * Math.PI) / 180)) / Math.PI) / 2) * n - y) * ext);
  field(1, new TextEncoder().encode(name), layer);
  for (const f of features) {
    const tags: number[] = [], geo: number[] = [], body: number[] = []; for (const [k, v] of Object.entries(f.tags)) { varint(id(keys, k), tags); varint(id(vals, v), tags); }
    let cx = 0, cy = 0; const go = (i: number) => { const a = X(f.p[i]!), b = Y(f.p[i + 1]!); varint(zig(a - cx), geo); varint(zig(b - cy), geo); cx = a; cy = b; };
    varint(1 | (1 << 3), geo); go(0); varint(2 | ((f.p.length / 2 - 1) << 3), geo); for (let i = 2; i < f.p.length; i += 2) go(i);
    field(2, tags, body); body.push(24, 2); field(4, geo, body); field(2, body, layer);
  }
  for (const k of keys) field(3, new TextEncoder().encode(k), layer);
  for (const v of vals) { const b: number[] = []; if (typeof v === 'string') field(1, new TextEncoder().encode(v), b); else if (typeof v === 'boolean') b.push(56, v ? 1 : 0); else b.push(25, ...new Uint8Array(Float64Array.of(v).buffer)); field(4, b, layer); }
  layer.push(40); varint(ext, layer); layer.push(120, 2); const out: number[] = []; field(3, layer, out); return Uint8Array.from(out);
}

const KIND = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'street'];
/** a number from 0 to 1 that is always the same for the same two */
export const h = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x: number, y: number) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, s = (t: number) => t * t * (3 - 2 * t); return (h(i, j) * (1 - s(u)) + h(i + 1, j) * s(u)) * (1 - s(v)) + (h(i, j + 1) * (1 - s(u)) + h(i + 1, j + 1) * s(u)) * s(v); };
/** A made-up speed against free flow: jams of a few kilometres that are worse one way than the other, and drift slowly. */
export function invented(x: number, z: number, dx: number, dz: number, cl: number, t: number): number {
  const way = dx * 0.7 + dz * 0.7 > 0 ? 0 : 50, jam = noise(x / 2600 + way + t / 1800, z / 2600 - way), fine = noise(x / 420 + way, z / 420 + 9 + t / 600);
  return Math.max(0.05, Math.min(1, 1.12 - Math.max(0, jam - 0.42) * (cl < 2 ? 2.6 : 1.7) - fine * 0.22));
}
/** The roads of one line as a maker might have them: moved by a few metres, in pieces of its own, one for each direction. */
export function traffic(p: number[], cl: number, link: boolean, one: boolean, t: number, shut = false): Feature[] {
  const out: Feature[] = [], L: [number, number][] = [];
  for (let i = 0; i + 3 < p.length; i += 2) { const d = Math.hypot(p[i + 2]! - p[i]!, p[i + 3]! - p[i + 1]!), m = Math.max(1, Math.ceil(d / 170)); for (let k = i ? 1 : 0; k <= m; k++) { const x = p[i]! + ((p[i + 2]! - p[i]!) * k) / m, z = p[i + 1]! + ((p[i + 3]! - p[i + 1]!) * k) / m; L.push([x + (noise(x / 900, z / 900) - 0.5) * 7, z + (noise(x / 900 + 40, z / 900) - 0.5) * 7]); } }
  for (let i = 0; i + 1 < L.length; i += 2) {
    const c = L.slice(i, i + 3); if (c.length < 2) break; const [ax, az] = c[0]!, [bx, bz] = c[c.length - 1]!, d = Math.hypot(bx - ax, bz - az) || 1;
    for (const way of one ? [1] : [1, -1]) { const q = way > 0 ? c : [...c].reverse(), r = invented((ax + bx) / 2, (az + bz) / 2, ((bx - ax) / d) * way, ((bz - az) / d) * way, cl, t); out.push({ p: q.flat(), tags: { road_category: KIND[cl]! + (link ? '_link' : ''), relative_speed: Math.round(r * 100) / 100, ...(shut ? { road_closure: true } : {}), ...(one ? {} : { part_of_two_way_road: true }) } }); }
  }
  return out;
}
