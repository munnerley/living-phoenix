import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { CITY_DIR, tilesCity, tilesDir } from '../../../server/src/core/load.ts';
import type { AdapterContext } from '../../../server/src/core/adapter.ts';
import type { Entity } from '../../../shared/model.ts';
import { asOf, dayAgo, density, isStale, STALE_MS, trend } from '../../../shared/river.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { decodeHeight } from '../../../web/src/engine/codec.ts';
import { layerOfEntity } from '../../../web/src/live/layers.ts';
import feeds, { GAUGES, history, latest } from '../adapters/env/river.ts';
import { places, SITES } from '../adapters/env/river-landmarks.ts';

const NOW = Date.parse('2026-12-25T23:40:00Z'), H = 3600e3, iso = (t: number) => new Date(t).toISOString().replace('.000Z', '+00:00');
/** A row the way the USGS service sends it: values are strings, times are UTC. */
const row = (site: string, code: string, t: number, value: string | null, more: object = {}) => ({ type: 'Feature', properties: { monitoring_location_id: 'USGS-' + site, parameter_code: code, time: iso(t), value, unit_of_measure: code === '00060' ? 'ft^3/s' : 'ft', approval_status: 'Provisional', ...more } });
/** A reading every 15 minutes for 24 hours, ending now. */
const day = (f: (hoursAgo: number) => number): [number, number][] => Array.from({ length: 97 }, (_, i) => { const h = 24 - i / 4; return [Math.round((NOW - h * H) / 1000), f(h)] as [number, number]; });

describe('river gauges: reading the USGS service', () => {
  it('takes flow (00060) and gauge height (00065) for each station, whatever order they come in', () => {
    const d = latest([row('09511300', '00065', NOW - H, '2.25'), row('09502000', '00060', NOW - H, '5.19'), row('09511300', '00060', NOW - H, '419'), row('09502000', '00065', NOW - H, '2.42')], NOW);
    expect(d.get('USGS-09502000')).toEqual({ flow: { t: NOW - H, v: 5.19 }, stage: { t: NOW - H, v: 2.42 } });
    expect(d.get('USGS-09511300')).toEqual({ flow: { t: NOW - H, v: 419 }, stage: { t: NOW - H, v: 2.25 } });
  });
  it('keeps a reading of zero: a dry river is a measurement', () => expect(latest([row('09512165', '00060', NOW - H, '0.00')], NOW).get('USGS-09512165')?.flow?.v).toBe(0));
  it('uses the newest row where a station sends several', () => expect(latest([row('09502000', '00060', NOW - H, '8'), row('09502000', '00060', NOW - 3 * H, '900')], NOW).get('USGS-09502000')?.flow?.v).toBe(8));
  it('passes over missing values, error codes and series that ended years ago', () => {
    const bad = [row('09502000', '00060', NOW - H, null, { qualifier: 'UNAVAIL' }), row('09502000', '00060', NOW - H, ''), row('09502000', '00060', NOW - H, '-999999'), row('09502000', '00060', NOW - H, 'Ice'), row('09502000', '00060', Date.parse('2011-04-01T00:00:00Z'), '777')];
    expect(latest(bad, NOW).size).toBe(0);
  });
  it('sorts a history that comes unsorted, and drops gaps and anything older than a day', () => {
    const h = history([row('09511300', '00060', NOW - H, '422'), row('09511300', '00060', NOW - 5 * H, '430'), row('09511300', '00060', NOW - 2 * H, null), row('09511300', '00060', NOW - 30 * H, '999'), row('09502000', '00060', NOW - H, '5.19')], NOW);
    expect(h.get('USGS-09511300')).toEqual([[(NOW - 5 * H) / 1000, 430], [(NOW - H) / 1000, 422]]); expect(h.get('USGS-09502000')).toHaveLength(1);
  });
});

describe('river gauges: rising, falling or steady', () => {
  it('sees a dam release', () => expect(trend(day((h) => (h > 3 ? 8 : 900)))).toBe('rising'));
  it('sees the flow drop away', () => expect(trend(day((h) => 400 + h * 6))).toBe('falling'));
  it('calls small wobble steady, on a big river and on a trickle', () => {
    expect(trend(day((h) => 422 + Math.sin(h * 9) * 5))).toBe('steady');
    expect(trend(day((h) => (Math.round(h * 4) % 2 ? 4.76 : 5.64)))).toBe('steady'); // the real Salt River on 25 December
    expect(trend(day(() => 0))).toBe('steady');
  });
  it('speaks of the last six hours: yesterday’s release that has settled is steady now', () => expect(trend(day((h) => (h > 15 ? 8 : 900)))).toBe('steady'));
  it('says when a slow fall adds up over the day, though six hours of it are steady', () => {
    const slow = day((h) => 419 + h * 1.9); expect(trend(slow)).toBe('steady'); expect(dayAgo(slow)).toBeGreaterThan(460); expect(dayAgo(day(() => 420))).toBeNull(); expect(dayAgo(slow.slice(-40))).toBeNull();
  });
  it('is not thrown by one bad reading at the end', () => expect(trend(day((h) => (h === 0 ? 4000 : 420)))).toBe('steady'));
  it('says nothing when there is too little to go on', () => { expect(trend([])).toBeNull(); expect(trend(day(() => 5).slice(-3))).toBeNull(); expect(trend(day(() => 5).filter((_, i) => i < 60 || i > 95))).toBeNull(); });
});

describe('river gauges: stale readings', () => {
  it('allows for the hour or so a gauge normally takes to report', () => expect(isStale(NOW - 75 * 60e3, NOW)).toBe(false));
  it('marks a reading older than two hours', () => { expect(isStale(NOW - STALE_MS - 1, NOW)).toBe(true); expect(STALE_MS).toBe(2 * H); });
  it('marks a missing time', () => expect(isStale(0, NOW)).toBe(true));
});

describe('river gauges: looking at the past', () => {
  const f = { cfs: 400, t: NOW, hist: day((h) => 400 + h) };
  it('gives the newest reading now, and the one of the time in the past', () => { expect(asOf(f, NOW + H)).toBe(f); const p = asOf(f, NOW - 10 * H)!; expect(p.cfs).toBe(410); expect(p.t).toBe(NOW - 10 * H); expect(p.hist.at(-1)![1]).toBe(410); });
  it('has none for a time before its history', () => { expect(asOf(f, NOW - 40 * H)).toBeNull(); expect(asOf(undefined, NOW)).toBeNull(); });
});

describe('river streaks: how many', () => {
  it('grows with the measured flow, and a dry river has none', () => {
    const d = [0, 5, 50, 420, 1200, 3000].map((q) => density(q)!); expect(d[0]).toBe(0); for (let i = 1; i < d.length; i++) expect(d[i]).toBeGreaterThan(d[i - 1]); expect(d.at(-1)).toBeLessThanOrEqual(1);
  });
  it('has no opinion where nothing is measured', () => { expect(density(null)).toBeNull(); expect(density(undefined)).toBeNull(); expect(density(NaN)).toBeNull(); });
});

/** Runs the feed against made-up answers and returns what it published. */
async function poll(answers: (url: string) => unknown, id = 'salt-river') {
  const out = new Map<string, Entity[]>(), env: any[] = [], kept = new Map<string, unknown>(), urls: string[] = [];
  const ctx = { json: async (u: string) => { urls.push(u); const a = answers(u); if (a instanceof Error) throw a; return a; }, setEntities: (l: Entity[], scope = '') => out.set(scope, l), env: (...a: any[]) => env.push(a), secret: () => undefined, cacheGet: (k: string) => kept.get(k), cacheSet: (k: string, v: unknown) => kept.set(k, v), log: () => {} } as unknown as AdapterContext;
  let error: Error | undefined; try { await feeds.find((f) => f.id === id)!.poll!(ctx); } catch (e) { error = e as Error; }
  const all = [...out.values()].flat(); return { all, env, urls, error, get: (x: string) => all.find((e) => e.id === x) };
}
const now = () => Math.floor(Date.now() / 60e3) * 60e3;
const usual = (u: string) => (u.includes('latest-continuous') ? { features: GAUGES.flatMap((g, i) => [row(g.site, '00060', now() - H, String(i * 100)), row(g.site, '00065', now() - H, '2.5')]) } : { features: GAUGES.flatMap((g) => Array.from({ length: 97 }, (_, i) => row(g.site, '00060', now() - H * (24 - i / 4), '100'))) });

describe('river feed', () => {
  it('polls every 15 minutes', () => expect(feeds.map((f) => f.intervalMs)).toEqual([15 * 60e3, 15 * 60e3]));
  it('follows the four stations, and Priest Drive as before', async () => {
    const r = await poll(usual); expect(r.error).toBeUndefined(); expect(GAUGES.map((g) => g.site).sort()).toEqual(['09502000', '09510000', '09511300', '09512165']);
    expect(r.get('salt-river:USGS-09512165')).toMatchObject({ kind: 'gauge', source: 'salt-river', basis: 'observed', label: 'Salt River at Priest Drive', lat: 33.43411, lon: -111.96133, props: { readings: [{ name: 'Flow', unit: 'm³/s' }, { name: 'Gauge height', unit: 'm' }], url: 'https://waterdata.usgs.gov/monitoring-location/USGS-09512165/' } });
    for (const g of GAUGES) { const e = r.get('salt-river:USGS-' + g.site)!; expect((e.props.flow as any).hist).toHaveLength(97); expect(e.props.url).toBe(`https://waterdata.usgs.gov/monitoring-location/USGS-${g.site}/`); }
  });
  it('asks the service twice a round, not once a station', async () => expect((await poll(usual)).urls).toHaveLength(2));
  it('still gives the readings when the history cannot be had', async () => { const r = await poll((u) => (u.includes('latest-continuous') ? usual(u) : new Error('HTTP 503'))); expect(r.error).toBeUndefined(); expect(r.get('salt-river:USGS-09502000')!.props.flow).toMatchObject({ cfs: expect.any(Number), hist: [] }); });
  it('keeps the last reading of a silent gauge, with its own time, so the page can call it stale', async () => {
    const r = await poll((u) => (u.includes('latest-continuous') ? { features: [row('09502000', '00060', now() - 9 * H, '5.2')] } : { features: [] })), e = r.get('salt-river:USGS-09502000')!;
    expect(e.t).toBe(now() - 9 * H); expect(isStale((e.props.flow as any).t, Date.now())).toBe(true);
  });
  it('reports a failure when no gauge answers, and the access points do not depend on it', async () => { const r = await poll(() => ({ features: [] })); expect(r.error?.message).toMatch(/no current reading/); expect(r.all.filter((e) => e.kind === 'place')).toHaveLength(0); expect(places()).toHaveLength(7); });
  it('never adds two gauges together: a place on the river below the Verde lists both and has no flow of its own', () => {
    for (const s of ['granite-reef', 'phon-d-sutton']) { const p = places().find((e) => e.id === 'river-landmarks:site-' + s)!.props; expect(p.gauges).toEqual(['salt-river:USGS-09502000', 'salt-river:USGS-09511300']); expect(p.flow).toBeUndefined(); }
  });
  it('marks the weather there as estimated, because it comes from a model', async () => {
    const at = { current: { time: now() / 1000, temperature_2m: 16.8, wind_speed_10m: 1.65, wind_direction_10m: 247 } }, r = await poll(() => [at, at, at], 'river-weather');
    expect(r.env[0][0]).toBe('riverWeather'); expect(r.env[0][1].corridor).toEqual({ tempC: 16.8, windMps: 1.7, windDir: 247 }); expect(r.env[0][3]).toBe('estimated');
  });
  it('sends no name or address with its requests', async () => { for (const id of ['salt-river', 'river-weather']) for (const u of (await poll(usual, id)).urls) expect(u).not.toMatch(/dan|munnerley|living|nextlab|asu|@/i); });
});

describe('Lower Salt River on the map', () => {
  const R = JSON.parse(readFileSync(join(CITY_DIR, 'static/river.json'), 'utf8')).reaches as { id: string; name: string; gauge?: string; line: number[] }[];
  const line = (id: string) => { const l = R.find((r) => r.id === id)!.line, o: [number, number][] = []; for (let i = 0; i < l.length; i += 3) o.push([l[i], l[i + 1]]); return o; };
  const near = (id: string, lat: number, lon: number) => Math.min(...line(id).map(([x, n]) => Math.hypot(x - toX(lon), n + toZ(lat))));
  it('has the seven access points, each by the water', () => {
    expect(SITES.map((s) => s.name)).toEqual(['Water Users', 'Blue Point', 'Pebble Beach', 'Goldfield', 'Coon Bluff', 'Phon D. Sutton', 'Granite Reef']);
    for (const s of SITES) expect(Math.min(near('salt', s.lat, s.lon), near('below', s.lat, s.lon)), s.name).toBeLessThan(450);
  });
  it('stands the gauges on their rivers', () => { for (const [r, s] of [['salt', '09502000'], ['verde', '09511300']]) { const g = GAUGES.find((x) => x.site === s)!; expect(near(r, g.lat, g.lon), s).toBeLessThan(80); expect(R.find((x) => x.id === r)!.gauge).toBe('salt-river:USGS-' + s); } });
  it('gives the river below the Verde no gauge, because it has none', () => expect(R.find((r) => r.id === 'below')!.gauge).toBeUndefined());
  it('joins the three reaches where the rivers meet', () => { const [s, v, b] = [line('salt').at(-1)!, line('verde').at(-1)!, line('below')[0]]; for (const p of [s, v]) expect(Math.hypot(p[0] - b[0], p[1] - b[1])).toBeLessThan(15); });
  it('puts gauges and access points in the River conditions layer', () => { const e = (kind: string) => layerOfEntity({ kind, source: 'salt-river' } as Entity); expect(e('gauge')?.id).toBe('river'); expect(e('place')?.id).toBe('river'); expect(e('gauge')?.group).toBe('Nature'); });
  const city = tilesDir();
  it.skipIf(!existsSync(city + '/height.bin.gz') || tilesCity() !== 'phoenix')('follows the bottom of its valley, and runs downhill', () => {
    const m = JSON.parse(readFileSync(city + '/meta.json', 'utf8')), z = gunzipSync(readFileSync(city + '/height.bin.gz')), h = decodeHeight(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer, m.gw, m.gh);
    const at = (x: number, n: number) => h[Math.round((n - m.gn0) / m.cell) * m.gw + Math.round((x - m.gx0) / m.cell)] / 16;
    for (const id of ['salt', 'verde', 'below']) {
      const p = line(id), over = p.map(([x, n]) => { let lo = Infinity; for (let a = -250; a <= 250; a += 31) for (let b = -250; b <= 250; b += 31) lo = Math.min(lo, at(x + a, n + b)); return at(x, n) - lo; }).sort((a, b) => a - b);
      expect(over[over.length >> 1], id + ' height above the lowest ground nearby').toBeLessThan(2.5); expect(at(...p[0]), id).toBeGreaterThanOrEqual(at(...p.at(-1)!) - 0.5);
    }
  });
});
