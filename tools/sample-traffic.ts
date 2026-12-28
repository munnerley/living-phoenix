/**
 * Invented traffic, to try the Live traffic layer without a key: a stand-in for TomTom's flow tiles that answers at the same
 * addresses and in the same form. The page says that the speeds are samples whenever it is not TomTom that it asks.
 *
 *   npx tsx tools/sample-traffic.ts            # port 8809; reads the lines of the roads from TILES_DIR or web/public
 *   TOMTOM_BROWSER_KEY=sample TOMTOM_BASE=http://localhost:8809 npm start
 *
 * The lines are our own roads, moved a few metres and cut in other places, since a maker's never lie quite on ours. Roads that
 * go both ways come as two lines, one for each direction, marked as halves.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { decodeTile } from '../web/src/engine/codec.ts';
import { toLat, toLon, toX, toZ } from '../shared/geo.ts';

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
const h = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = join(process.env.TILES_DIR || fileURLToPath(new URL('../web/public', import.meta.url)), 'city/w'), read = (id: string) => { try { const b = gunzipSync(readFileSync(join(dir, id + '.bin.gz'))); return decodeTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer); } catch { return null; } };
  const kept = new Map<string, ReturnType<typeof read>>(), tile = (id: string) => { let v = kept.get(id); if (v === undefined) kept.set(id, (v = read(id))); return v; };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'tomtom-api-key,tomtom-api-version,accept', 'access-control-max-age': '600' };
  createServer((req, res) => {
    const m = /^\/maps\/orbis\/traffic\/flow\/vector\/tile\/(\d+)\/(\d+)\/(\d+)$/.exec((req.url ?? '').split('?')[0]!); if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return; } if (!m) { res.writeHead(404, cors).end(); return; }
    if (!req.headers['tomtom-api-key']) { res.writeHead(403, cors).end(); return; }
    const [z, x, y] = m.slice(1).map(Number) as [number, number, number], n = 2 ** z, lon = (a: number) => (a / n) * 360 - 180, lat = (b: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * b) / n))) * 180) / Math.PI, w = toX(lon(x)), e = toX(lon(x + 1)), t0 = toZ(lat(y)), t1 = toZ(lat(y + 1)), out: Feature[] = [], now = Date.now() / 1000;
    const from = (d: NonNullable<ReturnType<typeof read>>, part: string, cx: number, cz: number, u: number, most: number) => {
      const P = d.s[part + 'p'] as Int16Array | undefined, N = d.s[part + 'n'] as Uint16Array, A = d.s[part + 'a'] as Uint8Array; if (!P) return;
      for (let j = 0, i = 0; j < N.length; i += N[j++]!) {
        const k = A[j * 3]!, cl = k & 7; if (cl > most) continue; const p: number[] = []; for (let q = i; q < i + N[j]!; q++) p.push(cx + P[q * 3]! * u, cz + P[q * 3 + 2]! * u);
        if (cl === 5 && h(Math.round(p[0]!), Math.round(p[1]!)) > 0.2) continue; // few of the small streets have speeds
        const shut = cl === 3 && h(Math.round(p[0]! / 7), Math.round(p[1]! / 7)) > 0.985; for (const f of traffic(p, cl, !!(k & 16), !!(k & 8), now, shut)) { let a = 1e9, b = -1e9, c = 1e9, g = -1e9; for (let q = 0; q < f.p.length; q += 2) { a = Math.min(a, f.p[q]!); b = Math.max(b, f.p[q]!); c = Math.min(c, f.p[q + 1]!); g = Math.max(g, f.p[q + 1]!); } if (b > w && a < e && g > t0 && c < t1) out.push(f); }
      }
    };
    if (z < 12) { const d = tile('far'); if (d) from(d, 'M', d.head.at[0], -d.head.at[1], d.head.unit, 3); }
    else for (let a = Math.floor(w / 4000); a <= Math.floor(e / 4000); a++) for (let b = Math.floor(-t1 / 4000); b <= Math.floor(-t0 / 4000); b++) { const d = tile(`${a}_${b}`); if (d) for (const part of z > 12 ? ['M', 'S'] : ['M']) from(d, part, (a + 0.5) * 4000, -(b + 0.5) * 4000, 1 / 16, 5); }
    const body = encode(out, z, x, y); res.writeHead(200, { ...cors, 'content-type': 'application/vnd.mapbox-vector-tile', 'cache-control': 'max-age=60', 'content-length': String(body.length) }).end(body);
  }).listen(+(process.env.SAMPLE_PORT ?? 8809), '127.0.0.1', () => console.log('invented traffic on ' + (process.env.SAMPLE_PORT ?? 8809)));
}
