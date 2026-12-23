import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { localTime } from '../../../server/src/core/adapter.ts';
import { tilesCity, tilesDir } from '../../../server/src/core/load.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { decodeHeight } from '../../../web/src/engine/codec.ts';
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
  it('leaves out alerts for the far deserts of Maricopa County', () => expect(titles(alert({ geocode: { UGC: ['AZZ534', 'AZZ537'] } }))).toEqual([]));
  it('keeps a county flood warning only where its area touches the map', () => {
    const flood = { event: 'Flash Flood Warning', severity: 'Severe', geocode: { UGC: ['AZC013'] } };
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
  it('draws the light rail and streetcar on their own lines', () => { const s = JSON.parse(existsSync(city + '/shapes.json') ? readFileSync(city + '/shapes.json', 'utf8') : gunzipSync(readFileSync(city + '/shapes.json.gz')).toString()); for (const id of ['A', 'B', 'S']) expect(s.rail[id]?.lines.length).toBeGreaterThan(0); expect(Object.keys(s.bus).length).toBeGreaterThan(50); });
});
