import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { localTime } from '../../../server/src/core/adapter.ts';
import { tilesCity, tilesDir } from '../../../server/src/core/load.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { KINDS } from '../../../web/src/engine/trees.ts';
import { decodeHeight, decodeTile } from '../../../web/src/engine/codec.ts';
import { alertEvents } from '../adapters/env/alerts.ts';

// What is true of Phoenix in particular. The tests every city must pass are in tests/.

describe('time', () => {
  it('keeps Mountain Standard Time all year: Arizona has no daylight saving', () => {
    expect(localTime('2026-07-04T21:30:00')).toBe(Date.parse('2026-07-04T21:30:00-07:00'));
    expect(localTime('2026-12-23T12:00:00')).toBe(Date.parse('2026-12-23T12:00:00-07:00'));
  });
});

describe('weather alerts', () => {
  const now = Date.parse('2026-12-23T20:00:00Z');
  const alert = (o: object, geometry: object | null = null) => ({ geometry, properties: { id: 'x', status: 'Actual', messageType: 'Alert', event: 'Freeze Warning', severity: 'Moderate', certainty: 'Likely', sent: '2026-12-23T10:00:00-07:00', onset: '2026-12-24T00:00:00-07:00', ends: '2026-12-24T09:00:00-07:00', areaDesc: 'Central Phoenix', geocode: { UGC: ['AZZ543'] }, ...o } });
  const box = (lat: number, lon: number) => ({ type: 'Polygon', coordinates: [[[lon, lat], [lon + 0.1, lat], [lon + 0.1, lat + 0.1], [lon, lat + 0.1], [lon, lat]]] });
  const titles = (...f: object[]) => alertEvents({ features: f }, now).map((e) => e.title);
  it('gives the times in Phoenix', () => expect(titles(alert({}))).toEqual(['Freeze warning from Thu 12:00 AM until Thu 9:00 AM']));
  it('leaves out alerts for the far deserts of Maricopa County', () => expect(titles(alert({ geocode: { UGC: ['AZZ534', 'AZZ556'] } }))).toEqual([]));
  it('keeps a county flood warning only where its area touches the map', () => {
    const flood = { event: 'Flash Flood Warning', severity: 'Severe', geocode: { UGC: ['AZC013'] } };
    expect(alertEvents({ features: [alert({ ...flood, geocode: { UGC: ['AZC021'] } }, box(33.38, -111.6))] }, now)).toHaveLength(1);
    expect(alertEvents({ features: [alert(flood, box(33.45, -112.1))] }, now)).toHaveLength(1);
    expect(alertEvents({ features: [alert(flood, box(32.95, -112.8))] }, now)).toEqual([]);
  });
  it('lists a pollution advisory, which the service leaves unrated', () => { const [e] = alertEvents({ features: [alert({ event: 'Air Quality Alert', severity: 'Unknown' })] }, now); expect(e).toMatchObject({ kind: 'weather-alert', severity: 1 }); });
  it('leaves out messages about people, and alerts that have ended', () => expect(titles(alert({ event: 'Child Abduction Emergency' }), alert({ ends: '2026-12-23T09:00:00-07:00' }))).toEqual([]));
});

const city = tilesDir();
describe.skipIf(!existsSync(city + '/meta.json') || tilesCity() !== 'phoenix')('baked city', () => {
  it('stands Camelback and South Mountain above the valley floor', () => {
    const meta = JSON.parse(readFileSync(city + '/meta.json', 'utf8')), z = gunzipSync(readFileSync(city + '/height.bin.gz')), h = decodeHeight(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer, meta.gw, meta.gh);
    const at = (lat: number, lon: number) => h[Math.round((-toZ(lat) - meta.gn0) / meta.cell) * meta.gw + Math.round((toX(lon) - meta.gx0) / meta.cell)] / 16;
    expect(at(33.4484, -112.074)).toBeGreaterThan(310); expect(at(33.4484, -112.074)).toBeLessThan(350);
    expect(at(33.5148, -111.9617)).toBeGreaterThan(700); expect(at(33.3333, -112.0641)).toBeGreaterThan(700);
  });
  it('reaches every city of the valley, with buildings in each', () => {
    const has = new Set((JSON.parse(readFileSync(city + '/meta.json', 'utf8')).tiles.b as [number, number][]).map(([x, y]) => `${x}_${y}`));
    const towns: Record<string, [number, number]> = { Glendale: [33.5387, -112.186], Scottsdale: [33.4936, -111.924], Tempe: [33.4255, -111.94], Mesa: [33.4152, -111.8315], Gilbert: [33.3536, -111.7895], Chandler: [33.3034, -111.8414], 'Queen Creek': [33.2487, -111.6343], 'Apache Junction': [33.4152, -111.5495], Anthem: [33.8673, -112.13], Buckeye: [33.3703, -112.5838], Surprise: [33.6292, -112.3679], 'San Tan Valley': [33.165, -111.56] };
    expect(Object.keys(towns).filter((n) => !has.has(`${Math.floor(toX(towns[n][1]) / 1000)}_${Math.floor(-toZ(towns[n][0]) / 1000)}`))).toEqual([]);
  });
  it('grows saguaros in the preserves, palms and shade trees in Tempe, and no saguaros in the farmland', () => {
    const count = (lat: number, lon: number) => {
      const z = gunzipSync(readFileSync(`${city}/t/${Math.floor(toX(lon) / 1000)}_${Math.floor(-toZ(lat) / 1000)}.bin.gz`)), t = decodeTile(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer).s.t as Int16Array, n: Record<string, number> = {};
      for (let i = 3; i < t.length; i += 4) { const k = KINDS[t[i] >> 9]; n[k] = (n[k] ?? 0) + 1; } return n;
    };
    const south = count(33.3333, -112.0641), tempe = count(33.4255, -111.94), farm = count(33.50, -111.86);
    expect(south.saguaro).toBeGreaterThan(50); expect(south.palm ?? 0).toBe(0); expect(south.any ?? 0).toBe(0);
    expect(tempe.palm).toBeGreaterThan(20); expect(tempe.broadleaf).toBeGreaterThan(50); expect(farm.saguaro ?? 0).toBeLessThan(15);
  });
  it('draws the light rail and streetcar on their own lines', () => { const s = JSON.parse(existsSync(city + '/shapes.json') ? readFileSync(city + '/shapes.json', 'utf8') : gunzipSync(readFileSync(city + '/shapes.json.gz')).toString()); for (const id of ['A', 'B', 'S']) expect(s.rail[id]?.lines.length).toBeGreaterThan(0); expect(Object.keys(s.bus).length).toBeGreaterThan(50); });
  it('gives the trains a track each way, whole and side by side', () => {
    const s = JSON.parse(existsSync(city + '/shapes.json') ? readFileSync(city + '/shapes.json', 'utf8') : gunzipSync(readFileSync(city + '/shapes.json.gz')).toString()); type P = [number, number]; const pts = (l: number[]) => Array.from({ length: l.length / 4 }, (_, i): P => [l[i * 4], l[i * 4 + 1]]), far = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    for (const [id, km] of [['A', 27], ['B', 25], ['S', 4]] as const) {
      const ls = (s.rail[id].lines as number[][]).map(pts).filter((l) => l.reduce((d, p, i) => (i ? d + far(p, l[i - 1]) : 0), 0) > km * 1000); expect(ls, id).toHaveLength(2); const [a, b] = ls;
      expect(far(a[0], b.at(-1)!), id).toBeLessThan(600); expect(far(a.at(-1)!, b[0]), id).toBeLessThan(600);  // the one sets out from where the other arrives
      const gap = a.filter((_, i) => i % 20 === 0).map((p) => Math.min(...b.map((q) => far(p, q)))).sort((x, y) => x - y); if (id !== 'S') { expect(gap[gap.length >> 1], id).toBeGreaterThan(2); expect(gap[gap.length >> 1], id).toBeLessThan(12); }  // the streetcar goes round by other streets
    }
  });
});

describe('the city used when none is named', () => {
  // an update from Living Boston could bring its own default back in any one of these, and the others would not notice
  const at = (f: string) => readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf8');
  it.each([
    ['shared/city.ts', /id \|\|= '([a-z-]+)'/g], ['tools/city.sh', /^CITY=\$\{CITY:-([a-z-]+)\}/gm], ['tools/bake/geo.py', /environ\.get\('CITY'\) or '([a-z-]+)'/g], ['tools/dev/social.mjs', /env\.CITY \|\| '([a-z-]+)'/g],
    ['Dockerfile', /^ARG CITY=([a-z-]+)/gm], ['compose.yaml', /\$\{CITY:-([a-z-]+)\}/g], ['deploy/setup.sh', /\$\{CITY:-([a-z-]+)\}/g],
  ])('is Phoenix in %s', (f, re) => { const found = [...at(f).matchAll(re)].map((m) => m[1]); expect(found.length).toBeGreaterThan(0); expect(new Set(found)).toEqual(new Set(['phoenix'])); });
});
