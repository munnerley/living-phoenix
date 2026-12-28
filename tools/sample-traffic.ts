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
import { encode, h, traffic, type Feature } from '../tests/invented-traffic.ts';
import { decodeTile } from '../web/src/engine/codec.ts';
import { toX, toZ } from '../shared/geo.ts';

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
