import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Db } from '../../../server/src/core/db.ts';
import { loadAdapters, loadRegistry } from '../../../server/src/core/load.ts';
import { Runner } from '../../../server/src/core/runtime.ts';
import { Store } from '../../../server/src/core/store.ts';
import { CITY } from '../../../shared/city.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { DRY, echo, echoes, overhead, rate } from '../../../shared/radar.ts';
import { SkyMap } from '../../../web/src/live/skymap.ts';
import { due, warningColor } from '../../../web/src/live/storm.ts';
import { windAt } from '../../../web/src/live/wind.ts';
import { Clock } from '../../../web/src/ui/clock.ts';
import { U } from '../../../web/src/engine/env.ts';
import { NetCdf } from '../adapters/env/_netcdf.ts';
import { began, look, seen, stamp, windowOf, type Axes, type Picture } from '../adapters/env/_goes.ts';
import { AREA, grid, hides, N } from '../adapters/env/clouds.ts';
import lightning, { lightningEvent, type Flash } from '../adapters/env/lightning.ts';
import radar, { covers, newest } from '../adapters/env/radar.ts';
import wind, { field, PLACES } from '../adapters/env/wind.ts';

const MIN = 60e3, FILE = readFileSync(new URL('./fixtures/goes18-lightning-20s.nc', import.meta.url)), KEY = 'GLM-L2-LCFA/2026/362/21/OR_GLM-L2-LCFA_G18_s20263622141000_e20263622141200_c20263622141215.nc';
const MID = { lat: (CITY.bounds.south + CITY.bounds.north) / 2, lon: (CITY.bounds.west + CITY.bounds.east) / 2 };

describe('reading NOAA’s files', () => {
  it('finds the flashes in a real file of the lightning mapper', async () => {
    const f = await NetCdf.open(async (a, b) => FILE.subarray(a, b)), v = async (n: string, u = false) => [...(await f.values(n, undefined, u)).data];
    expect((await v('flash_lat')).map((x) => +x.toFixed(2))).toEqual([-2.26, 4.29, -35.66]); expect((await v('flash_lon')).map((x) => +x.toFixed(2))).toEqual([-100.29, -124.22, -138.5]);
    expect((await v('flash_time_offset_of_first_event', true)).map((x) => +x.toFixed(1))).toEqual([-0, 11.4, 19]); expect(await v('flash_quality_flag', true)).toEqual([0, 0, 0]);
  });
  it('says so when it is given something else, or half a file', async () => { await expect(NetCdf.open(async () => Buffer.from('<html>502</html>'))).rejects.toThrow(); const f = await NetCdf.open(async (a, b) => FILE.subarray(a, Math.min(b, 60000))); expect(() => f.about('flash_lat')).toThrow(); });
  it('reads the time in a file’s name, and writes it', () => { expect(new Date(began(KEY)!).toISOString()).toBe('2026-12-28T21:41:00.000Z'); expect(stamp(Date.UTC(2026, 11, 28, 21, 41, 5))).toEqual({ dir: '2026/362/21/', s: '20263622141' + '05' }); expect(began('index.html')).toBeUndefined(); });
  it('knows where the satellite sees a place: the worked example of NOAA’s own guide', () => { const [x, y] = seen(33.846162, -84.690932, 0, -75); expect(x).toBeCloseTo(-0.024052, 5); expect(y).toBeCloseTo(0.09534, 5); });
});

describe('where the clouds are', () => {
  const a: Axes = { x0: -0.069972, dx: 5.6e-5, y0: 0.128212, dy: -5.6e-5, cols: 2500, rows: 1500, lon0: -137 };
  /** A picture made up from what stands over each place, `h` metres up. */
  const made = (v: (lat: number, lon: number) => number, h = 0): Picture => {
    const w = windowOf(a, AREA), rows = w[2] - w[0], cols = w[3] - w[1], data = new Float64Array(rows * cols).fill(NaN);
    for (let i = 0; i <= 500; i++) for (let j = 0; j <= 500; j++) { const lat = AREA[1] - 0.2 + ((AREA[3] - AREA[1] + 0.4) * i) / 500, lon = AREA[0] - 0.2 + ((AREA[2] - AREA[0] + 0.4) * j) / 500, [x, y] = seen(lat, lon, h, a.lon0), c = Math.round((x - a.x0) / a.dx) - w[1], r = Math.round((y - a.y0) / a.dy) - w[0]; if (c >= 0 && r >= 0 && c < cols && r < rows) data[r * cols + c] = v(lat, lon); }
    return { a, r0: w[0], c0: w[1], rows, cols, data };
  };
  it('keeps the map inside the picture of GOES-West', () => { const w = windowOf(a, AREA); expect(w[0]).toBeGreaterThan(0); expect(w[1]).toBeGreaterThan(0); expect(w[2]).toBeLessThan(a.rows); expect(w[3]).toBeLessThan(a.cols); });
  it('puts cloud in the west in the west', () => { const g = grid(made((_, lon) => (lon < MID.lon ? 1 : 0)), undefined, undefined), row = N * (N / 2); expect(g.blind).toBe(0); expect(g.cover[row + 8]).toBeGreaterThan(80); expect(g.cover[row + N - 8]).toBe(0); expect([...g.tops].every((t) => t === 0)).toBe(true); });
  it('puts cloud in the north in the north', () => { const g = grid(made((lat) => (lat > MID.lat ? 1 : 0)), undefined, undefined); expect(g.cover[N * 8 + 32]).toBeGreaterThan(80); expect(g.cover[N * (N - 8) + 32]).toBe(0); });
  it('moves a high cloud back over the place it is above', () => {
    const over = (lat: number, lon: number) => (Math.hypot(lat - MID.lat, (lon - MID.lon) * 0.83) < 0.08 ? 1 : 0), H = 12000, at = (g: { cover: Uint8Array }) => { let x = 0, y = 0, s = 0; g.cover.forEach((v, k) => { x += (k % N) * v; y += Math.floor(k / N) * v; s += v; }); return [x / s, y / s]; };
    const right = at(grid(made(over, H), made(() => H, H), undefined)), wrong = at(grid(made(over, H), undefined, undefined)), c = N / 2 - 0.5; expect(Math.hypot(right[0] - c, right[1] - c)).toBeLessThan(0.6); expect(Math.hypot(wrong[0] - c, wrong[1] - c)).toBeGreaterThan(3);
  });
  it('counts thin cloud for as much as it hides', () => { const all = made(() => 1), g = (d: number) => grid(all, undefined, made(() => d)).cover[N * 32 + 32]; expect(g(1)).toBeLessThan(30); expect(g(3)).toBeGreaterThan(45); expect(g(3)).toBeLessThan(60); expect(g(20)).toBeGreaterThan(95); expect(hides(0)).toBe(0); });
  it('says how much it could not see', () => { expect(grid(made(() => NaN), undefined, undefined).blind).toBe(N * N); expect(look(made(() => 1), 45, -70, 0)).toBeNaN(); });
  it('draws high cloud as a veil and low cloud as a deck, and rain always under a deck', () => { expect(overhead(80, 100, 0)).toEqual({ deck: 0, veil: 0.8 }); expect(overhead(80, 20, 0)).toEqual({ deck: 0.8, veil: 0 }); expect(overhead(80, 100, 0.5).deck).toBeCloseTo(0.4); expect(overhead(0, 0, 0, 40).deck).toBe(1); expect(overhead(0, 0, 0).deck).toBe(0); });
});

describe('where it rains', () => {
  const B = covers(33.509, -112.06), px = (f: (x: number, y: number) => [number, number, number, number]) => { const d = new Uint8ClampedArray(512 * 512 * 4); for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) d.set(f(x, y), (y * 512 + x) * 4); return d; };
  it('knows what a radar picture covers', () => { expect(B.east - B.west).toBeCloseTo(2.8125, 6); expect(B.south).toBeCloseTo(32.3286, 3); expect(B.north).toBeCloseTo(34.6735, 3); expect(B.north - 33.509).toBeLessThan(33.509 - B.south); });
  it('reads the colors: none, light, heavy, hail', () => { expect(echo(0, 0, 0, 0)).toBe(DRY); expect(echo(0, 163, 224, 255)).toBe(20); expect(echo(255, 238, 0, 255)).toBe(35); expect(echo(193, 0, 0, 255)).toBe(50); expect(echo(255, 255, 255, 255)).toBe(65); expect(echo(200, 190, 160, 120)).toBeLessThan(15); });
  it('turns an echo into rain as the US radars do', () => { expect(rate(DRY)).toBe(0); expect(rate(20)).toBeLessThan(0.6); expect(rate(40)).toBeCloseTo(12.2, 0); expect(rate(75)).toBe(rate(53)); });
  it('lays the picture the right way up on the map', () => { const g = echoes(px((x, y) => (x < 256 && y < 256 ? [193, 0, 0, 255] : [0, 0, 0, 0])), 512, B, AREA, 40); expect(g[4 * 40 + 4]).toBe(50); expect(g[4 * 40 + 36]).toBe(DRY); expect(g[36 * 40 + 4]).toBe(DRY); });
  it('takes the newest picture, and only one of the kind it expects', () => { const t = 1798495200; expect(newest({ radar: { past: [{ time: t - 600, path: '/v2/radar/aa1' }, { time: t, path: '/v2/radar/bb2' }] } })).toEqual({ t: t * 1000, path: '/v2/radar/bb2' }); expect(newest({ radar: { past: [{ time: t, path: '/v2/radar/../../x?y' }] } })).toBeUndefined(); for (const x of [null, {}, { radar: { past: 'no' } }]) expect(newest(x)).toBeUndefined(); });
  it('rains over the spot the radar shows, and nowhere else', async () => {
    const m = new SkyMap(async () => ({ data: px((x) => (x < 256 ? [255, 170, 0, 255] : [0, 0, 0, 0])), size: 512 })), z = toZ(MID.lat), west = toX(MID.lon - 0.3), east = toX(MID.lon + 0.3), b64 = Buffer.from(new Uint8Array(N * N)).toString('base64'); expect(m.rainAt(west, z)).toBeUndefined();
    const clouds = { box: AREA, n: N, cover: b64, tops: b64 }; m.set(clouds, { url: 'https://x/1.png', bounds: covers(MID.lat, MID.lon), mercator: true }, 0); await vi.waitFor(() => expect(m.dbz).not.toBeNull());
    expect(m.rainAt(west, z)).toBeCloseTo(12.2, 0); expect(m.rainAt(east, z)).toBe(0); expect(m.rainAt(9e5, z)).toBeUndefined(); expect(U.uSkyOn.value).toBe(1); const s = m.showers(); expect(s.length).toBeGreaterThan(100); expect(Math.max(...s.map((c) => c.x))).toBeLessThan(toX(MID.lon) + 3000);
    for (let i = 0; i < 40; i++) m.update(0.5); const d = (U.uSkyMap.value as any).image.data as Uint8Array; expect(d[(N * 32 + 8) * 2]).toBeGreaterThan(200); expect(d[(N * 32 + N - 8) * 2]).toBeLessThan(5);  // cloud over the rain, though the satellite's was empty
    m.set(undefined, undefined, 0); expect(U.uSkyOn.value).toBe(0); expect(m.rainAt(west, z)).toBeUndefined();
  });
});

describe('weather that is no longer true', () => {
  it('is not shown: a reading older than it may be counts as none', () => { const env = new Map([['clouds', { t: 1000, value: 'c' }]]), c = (now: number) => Clock.prototype.recent.call({ isLive: true, live: { env }, now: () => now, env: (k: string) => env.get(k)?.value } as any, 'clouds', 500); expect(c(1400)).toBe('c'); expect(c(1500)).toBeUndefined(); expect(Clock.prototype.recent.call({ isLive: true, live: { env: new Map() }, now: () => 0 } as any, 'clouds', 500)).toBeUndefined(); });
  it('takes the rain away when the next picture does not come, and asks again later', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000), px = new Uint8ClampedArray(64 * 64 * 4).fill(0).map((_, i) => [255, 170, 0, 255][i % 4]); let fail = false, asked = 0, b64 = Buffer.from(new Uint8Array(N * N)).toString('base64');
    const m = new SkyMap(async () => { asked++; if (fail) throw new Error('502'); return { data: px, size: 64 }; }), clouds = { box: AREA, n: N, cover: b64, tops: b64 }, r = (n: number) => ({ url: `https://x/${n}.png`, bounds: covers(MID.lat, MID.lon), mercator: true }); m.set(clouds, r(1), 0); await vi.waitFor(() => expect(m.dbz).not.toBeNull());
    fail = true; m.set(clouds, r(2), 0); await vi.waitFor(() => expect(m.dbz).toBeNull()); expect(m.picture).toBeNull(); expect(m.showers()).toEqual([]); m.set(clouds, r(2), 0); expect(asked).toBe(2); fail = false; now.mockReturnValue(62000); m.set(clouds, r(2), 0); await vi.waitFor(() => expect(m.dbz).not.toBeNull()); expect(asked).toBe(3); m.set(undefined, undefined, 0); now.mockRestore();
  });
});

describe('wind', () => {
  const answer = (v: number, a: number) => PLACES.map(() => ({ current: { time: '2026-12-28T22:00', wind_speed_10m: v, wind_direction_10m: a, wind_gusts_10m: v + 3 } }));
  it('blows toward the east when it comes from the west', () => { const f = field(answer(5, 270))!; expect(f.east[0]).toBe(5); expect(f.north[0]).toBeCloseTo(0); expect(f.gust).toBe(8); expect(new Date(f.t).toISOString()).toBe('2026-12-28T22:00:00.000Z'); });
  it('has no use for half an answer', () => { expect(field(answer(5, 270).slice(1))).toBeUndefined(); expect(field([...answer(5, 270).slice(1), {}])).toBeUndefined(); expect(field({ error: true })).toBeUndefined(); expect(field(answer(400, 0))).toBeUndefined(); });
  it('is read between the places, as x and z run on the map', () => { const f = { box: [0, 0, 1, 1] as [number, number, number, number], nx: 2, ny: 2, east: [0, 10, 0, 10], north: [4, 4, 0, 0] }; expect(windAt(f, 1, 0.5)).toEqual([5, -4]); expect(windAt(f, 0.5, 1)).toEqual([10, -2]); expect(windAt(f, -9, -9)).toEqual([0, -0]); });
});

describe('storms', () => {
  const now = Date.UTC(2026, 7, 1, 2), f = (n: number, ago: number, lat = MID.lat): Flash[] => Array.from({ length: n }, (_, i) => [lat, MID.lon, now - ago - i * 100]);
  it('tells of lightning over the map, and of none that is over or far off', () => {
    const [e] = lightningEvent(f(12, MIN), now); expect(e).toMatchObject({ kind: 'lightning', severity: 2, title: 'Lightning: 12 flashes in the last 15 minutes', basis: 'observed' }); expect(e.expires).toBe(now + 14 * MIN);
    expect(lightningEvent(f(1, 0), now)[0].title).toBe('Lightning: one flash in the last 15 minutes'); expect(lightningEvent(f(5, 16 * MIN), now)).toEqual([]); expect(lightningEvent(f(5, MIN, CITY.bounds.north + 0.3), now)).toEqual([]); expect(lightningEvent([], now)).toEqual([]);
  });
  it('shows each flash once, in order, and no faster than is easy on the eyes', () => { const l: Flash[] = [[1, 1, 3000], [2, 2, 1000], [3, 3, 1100], [4, 4, 9000]]; expect(due(l, 0, 4000).map((x) => x[2])).toEqual([1000, 3000]); expect(due(l, 3000, 9000).map((x) => x[2])).toEqual([9000]); expect(due(l, 9000, 9500)).toEqual([]); });
  it('gives each kind of warning its color', () => { const c = ['Tornado Warning', 'Severe Thunderstorm Warning', 'Flash Flood Warning', 'Dust Storm Warning', 'Blowing Dust Advisory', 'Extreme Heat Warning'].map(warningColor); expect(new Set(c).size).toBe(5); expect(c[3]).toBe(c[4]); });
});

/** The feeds run by the server's own scheduler against made-up answers. */
describe('the sky’s feeds', () => {
  let store: Store, run: Runner | undefined, asked: string[], down: boolean; const now = Date.UTC(2026, 11, 28, 21, 41, 45), t = now / 1000 - 105;
  beforeEach(() => {
    vi.useFakeTimers({ now }); for (const k of ['log', 'warn'] as const) vi.spyOn(console, k).mockImplementation(() => {}); asked = []; down = false; store = new Store();
    vi.stubGlobal('fetch', async (u: string | URL, o: any = {}) => {
      const url = String(u); asked.push(url); if (down) return new Response('', { status: 503 });
      if (/list-type/.test(url)) return new Response(`<ListBucketResult><Contents><Key>${KEY}</Key></Contents></ListBucketResult>`); if (url.includes(KEY)) { const r = /bytes=(\d+)-(\d+)/.exec(new Headers(o.headers).get('range') ?? ''); return new Response(new Uint8Array(r ? FILE.subarray(+r[1], +r[2] + 1) : FILE), { status: r ? 206 : 200 }); }
      if (/rainviewer/.test(url)) return new Response(JSON.stringify({ host: 'https://tilecache.rainviewer.com', radar: { past: [{ time: t, path: '/v2/radar/abc123' }] } })); return new Response(JSON.stringify(PLACES.map(() => ({ current: { time: '2026-12-28T21:30', wind_speed_10m: 4, wind_direction_10m: 90, wind_gusts_10m: 7 } }))));
    });
  });
  afterEach(() => { run?.stop(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const start = async (a: any) => { run = new Runner(a, store, new Db(':memory:'), {}); run.start(); await vi.advanceTimersByTimeAsync(50); };

  it('radar: names a picture round the city, its time, and who made it', async () => { await start(radar); const r = store.envs.get('radar')!; expect(r.t).toBe(t * 1000); expect((r.value as any).url).toMatch(/^https:\/\/tilecache\.rainviewer\.com\/v2\/radar\/abc123\/512\/7\/33\.509\/-112\.06\/2\/1_0\.png$/); expect(r.value).toMatchObject({ mercator: true, credit: 'Weather data by RainViewer', link: 'https://www.rainviewer.com/' }); });
  it('wind: asks once for all places', async () => { await start(wind); expect(asked).toHaveLength(1); expect((store.envs.get('wind')!.value as any).east).toEqual(PLACES.map(() => -4)); });
  it('lightning: reads the files, and has nothing to tell when the flashes are over the ocean', async () => { await start(lightning); expect(asked[0]).toContain('noaa-goes18.s3.amazonaws.com'); expect(store.envs.get('lightning')).toMatchObject({ t: Date.UTC(2026, 11, 28, 21, 41), value: { active: false, flashes: [] } }); expect([...store.events.values()]).toEqual([]); });
  it('says that it is down when it is', async () => { down = true; await start(radar); expect(store.envs.get('radar')).toBeUndefined(); expect(store.health.get('rainviewer-radar')?.state).not.toBe('ok'); });
  it('each has a record, and nothing in the browser calls anyone but this server', async () => {
    for (const [id, file] of [['goes-clouds', 'clouds'], ['goes-lightning', 'lightning'], ['rainviewer-radar', 'radar'], ['open-meteo-wind', 'wind']]) { expect(await loadAdapters(new RegExp(`^${id}$`)), id).toHaveLength(1); const r = loadRegistry().filter((x) => x.id === id); expect(r, id).toHaveLength(1); expect(r[0].adapter).toBe(`cities/phoenix/adapters/env/${file}.ts`); }
    for (const f of ['skymap', 'storm', 'wind']) expect(readFileSync(new URL(`../../../web/src/live/${f}.ts`, import.meta.url), 'utf8')).not.toMatch(/https?:\/\//); const c = JSON.stringify(CITY.text?.credits); expect(c).toContain('Weather data by RainViewer'); expect(c).toContain('https://www.rainviewer.com/'); expect(c).toContain('NOAA');
  });
});
