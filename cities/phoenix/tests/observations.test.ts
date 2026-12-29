import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Runner } from '../../../server/src/core/runtime.ts';
import { Store } from '../../../server/src/core/store.ts';
import { loadRegistry } from '../../../server/src/core/load.ts';
import { readingState, type StationObs } from '../../../shared/station.ts';
import { layerOfEntity } from '../../../web/src/live/layers.ts';
import { CITY } from '../../../shared/city.ts';
import { inBounds } from '../../../shared/model.ts';
import feed, { airport, AIRPORTS, newest, observation, OTHERS, REPORTS, STATION } from '../adapters/env/observations.ts';

const T = Date.parse('2026-12-26T23:51:00Z'), MIN = 60e3, H = 60 * MIN, ID = 'nws-observations:KPHX';
const q = (unitCode: string, value: number | null, qualityControl = 'V') => ({ unitCode: 'wmoUnit:' + unitCode, value, qualityControl });
/** What api.weather.gov/stations/KPHX/observations/latest sent on 26 December 2026, less the parts the map does not read. */
const answer = (t = T, more: object = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [-112.02, 33.43] }, properties: {
  station: 'https://api.weather.gov/stations/KPHX', stationId: 'KPHX', timestamp: new Date(t).toISOString().replace('.000Z', '+00:00'), rawMessage: 'KPHX 262351Z VRB04KT 10SM CLR 19/M08 A3021 RMK AO2 SLP224 T01941078 10211 20156 56011', textDescription: 'Clear',
  temperature: q('degC', 19.4), windDirection: q('degree_(angle)', null, 'Z'), windSpeed: q('km_h-1', 7.56), windGust: q('km_h-1', null, 'Z'), visibility: q('m', 16090, 'C'), relativeHumidity: q('percent', 15.148443630357), ...more } });
/** One airport's report as aviationweather.gov sent it on 29 December 2026, less the parts the map does not read. */
const report = (icaoId = 'KPHX', t = T, more: object = {}) => ({ icaoId, obsTime: t / 1000, temp: 19.4, dewp: -7.8, wdir: 'VRB', wspd: 4, visib: '10+', cover: 'CLR', clouds: [], ...more });
const obs = (more: object = {}) => observation(answer(T, more), T + 20 * MIN)?.obs;

describe('weather station: reading the National Weather Service', () => {
  it('takes the values and the time the station took them', () => expect(observation(answer(), T + 20 * MIN)).toEqual({ t: T, obs: { tempC: 19.4, humidity: 15, windMps: 2.1, windDir: 'variable', visibilityM: 16090, sky: 'Clear' } satisfies StationObs }));
  it('leaves out what the station did not report, and never makes it zero', () => { const o = obs({ temperature: q('degC', null), windSpeed: q('km_h-1', null), rawMessage: '', textDescription: '' })!; for (const k of ['tempC', 'windMps', 'windDir', 'gustMps', 'sky']) expect(o, k).not.toHaveProperty(k); });
  it('keeps a real zero: calm air is a measurement', () => expect(obs({ windSpeed: q('km_h-1', 0), windDirection: q('degree_(angle)', 0) })).toMatchObject({ windMps: 0 }));
  it('leaves out values the service itself marks as wrong or questioned', () => { for (const c of ['X', 'Q', 'B']) expect(obs({ temperature: q('degC', 61, c) }), c).not.toHaveProperty('tempC'); });
  it('goes by the unit that is sent, and leaves out one it does not know', () => { expect(obs({ temperature: q('degF', 67) })!.tempC).toBe(19.4); expect(obs({ windSpeed: q('m_s-1', 4) })!.windMps).toBe(4); expect(obs({ temperature: q('K', 292) })).not.toHaveProperty('tempC'); });
  it('says a direction is variable only where the report does', () => expect(obs({ rawMessage: '' })).not.toHaveProperty('windDir'));
  it('has nothing to say without a time, or with one that has not come yet', () => { expect(observation(answer(T, { timestamp: null }), T)).toBeNull(); expect(observation(answer(T + 2 * H), T)).toBeNull(); expect(observation({}, T)).toBeNull(); expect(observation(null, T)).toBeNull(); });
});

describe('weather stations: a list of readings', () => {
  const none = { temperature: q('degC', null, 'Z'), windGust: q('km_h-1', 9.5, 'S') };
  it('takes the newest that has a temperature, with its own time', () => expect(newest({ features: [answer(T, none), answer(T - 10 * MIN, { temperature: q('degC', 15.1) }), answer(T - 5 * MIN)] }, T)).toMatchObject({ t: T - 5 * MIN, obs: { tempC: 19.4 } }));
  it('has nothing where none has one, or there is no list', () => { for (const d of [{ features: [answer(T, none)] }, { features: [] }, { features: [null, {}] }, {}, null]) expect(newest(d, T)).toBeNull(); });
});
describe('weather stations: reading an airport report', () => {
  const read = (more: object = {}) => airport(report('KPHX', T, more), T + 20 * MIN)?.obs;
  it('gives the same reading as the Weather Service does', () => expect(airport(report(), T + 20 * MIN)).toEqual({ t: T, obs: { tempC: 19.4, humidity: 15, windMps: 2.1, windDir: 'variable', visibilityM: 16093, sky: 'Clear' } satisfies StationObs }));
  it('leaves out what is missing, and keeps calm air', () => { const o = read({ temp: null, dewp: null, wspd: 0, wdir: 0, visib: null, cover: undefined })!; expect(o).toEqual({ windMps: 0, windDir: 0 }); expect(read({ dewp: null })).not.toHaveProperty('humidity'); });
  it('says what falls or blows before the cloud', () => { expect(read({ cover: 'OVC', wxString: '-RA BR' })?.sky).toBe('Light Rain'); expect(read({ wxString: '+TSRA' })?.sky).toBe('Thunderstorm'); expect(read({ cover: 'BKN', wxString: 'BLDU' })?.sky).toBe('Blowing Dust'); expect(read({ cover: 'FEW', wxString: 'VCTS' })?.sky).toBe('Mostly Clear'); });
  it('reads gusts and short sight', () => expect(read({ wspd: 20, wgst: 35, wdir: 270, visib: 0.5 })).toMatchObject({ windMps: 10.3, gustMps: 18, windDir: 270, visibilityM: 805 }));
  it('has nothing to say without a usable time', () => { for (const r of [null, {}, report('KPHX', T, { obsTime: null }), report('KPHX', T + 2 * H)]) expect(airport(r, T)).toBeNull(); });
});
describe('weather stations: the list', () => {
  const all = [...AIRPORTS, ...OTHERS];
  it('has each once, on the map, with the airport of the city first', () => { expect(new Set(all.map((s) => s.id)).size).toBe(all.length); for (const s of all) expect(inBounds(s.lat, s.lon), s.id).toBe(true); expect(STATION.id).toBe((CITY as any).airport.icao); });
  it('has none at a home: those have call signs such as CW1234 or AB7XY', () => { for (const s of all) expect(s.id).toMatch(/^(K[A-Z]{3}|SRP\d\d)$/); });
});

/** The feed run by the server's own scheduler against made-up answers, a step at a time. */
describe('weather station: good, old, outage and back', () => {
  let store: Store, run: Runner, reply: (url: string) => Response | Promise<Response>, asked: { url: string; headers: Record<string, string> }[];
  const ok = (body: any) => (url: string) => new Response(JSON.stringify(url === REPORTS ? [body] : {}), { status: 200 });
  const go = (ms: number) => vi.advanceTimersByTimeAsync(ms), entity = () => store.entities.get(ID), state = () => readingState(entity()?.t, store.health.get('nws-observations'), Date.now());
  beforeEach(() => {
    vi.useFakeTimers({ now: T + 20 * MIN }); vi.spyOn(console, 'warn').mockImplementation(() => {}); asked = [];
    vi.stubGlobal('fetch', async (url: string, o: { headers: Record<string, string> }) => { asked.push({ url, headers: o.headers }); return reply(url); });
    store = new Store(); run = new Runner(feed, store, null, { SRP_STATIONS: '1' });
  });
  afterEach(() => { run.stop(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('puts one marker where the station stands, with its own time and a page to check it on', async () => {
    reply = ok(report()); run.start(); await go(10); expect(state()).toBe('current');
    expect(entity()).toMatchObject({ kind: 'sensor', source: 'nws-observations', basis: 'observed', label: STATION.name, lat: 33.427799, lon: -112.003465, t: T, props: { agency: 'National Weather Service', obs: { tempC: 19.4 }, url: expect.stringMatching(/^https:\/\/www\.weather\.gov\//) } });
    expect(store.health.get('nws-observations')).toMatchObject({ state: 'ok', entities: 1, newestObservation: T }); expect(layerOfEntity(entity()!)?.id).toBe('weather-stations');
  });
  it('a new download does not make an old observation look current', async () => {
    reply = ok(report()); run.start(); await go(10); await go(5 * H);
    expect(store.health.get('nws-observations')!.state).toBe('ok'); expect(Date.now() - store.health.get('nws-observations')!.lastSuccess!).toBeLessThan(15 * MIN); expect(entity()!.t).toBe(T); expect(state()).toBe('old');
  });
  it.each([
    ['refuses with an error', () => new Response('down', { status: 503 })],
    ['asks for fewer requests', () => new Response('', { status: 429, headers: { 'retry-after': '120' } })],
    ['does not answer in time', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
    ['sends something that is not JSON', () => new Response('<html>Maintenance</html>', { status: 200 })],
    ['sends an empty answer', () => new Response('{}', { status: 200 })],
  ])('an outage when the service %s: the last reading stays, with its own time, and then it recovers', async (_, broken) => {
    reply = ok(report()); run.start(); await go(10); expect(state()).toBe('current');
    reply = broken; await go(25 * MIN); expect(state()).toBe('outage'); expect(entity()).toMatchObject({ t: T, props: { obs: { tempC: 19.4 } } });
    const t2 = T + H; reply = ok(report('KPHX', t2, { temp: 17.2 })); await go(20 * MIN);
    expect(state()).toBe('current'); expect(entity()).toMatchObject({ t: t2, props: { obs: { tempC: 17.2 } } }); expect(store.health.get('nws-observations')).toMatchObject({ state: 'ok', failures: 0 });
  });
  it('drops a reading a day after it was taken, and then says there is none', async () => { reply = ok(report()); run.start(); await go(10); expect(entity()!.expires).toBe(T + 24 * H); await go(24 * H); store.sweep(); expect(entity()).toBeUndefined(); });
  it('an outage from the start has no reading to show', async () => { reply = () => new Response('', { status: 503 }); run.start(); await go(10); expect(entity()).toBeUndefined(); expect(state()).toBe('outage'); });
  it('asks at most once in five minutes, the time the service keeps an answer, and says nothing about who asks', async () => {
    reply = ok(report()); run.start(); await go(H); expect(feed.intervalMs).toBeGreaterThanOrEqual(5 * MIN); const urls = new Set(asked.map((a) => a.url)); expect(urls.size).toBe(1 + OTHERS.length); for (const u of urls) expect(asked.filter((a) => a.url === u).length).toBeLessThanOrEqual(1 + H / (feed.intervalMs * 0.95));
    for (const a of asked) { expect(a.url).toMatch(/^https:\/\/(aviationweather|api\.weather)\.gov\//); expect(JSON.stringify(a.headers)).not.toMatch(/dan|munnerley|living|nextlab|asu|@/i); }
  });
  it('puts every station that answers on the map, and says who runs it', async () => {
    reply = (url) => new Response(JSON.stringify(url === REPORTS ? AIRPORTS.map((s) => report(s.id)) : { features: [answer()] })); run.start(); await go(10);
    expect(store.health.get('nws-observations')).toMatchObject({ state: 'ok', entities: AIRPORTS.length + OTHERS.length }); expect(store.entities.get('nws-observations:SRP40')?.props).toMatchObject({ owner: 'Salt River Project', obs: { tempC: 19.4 } });
  });
  it('does not ask the Salt River Project\'s stations, or keep them, until that is switched on', async () => {
    run.stop(); store.setEntities('nws-observations', 'SRP40', [{ id: 'nws-observations:SRP40', kind: 'sensor', source: 'nws-observations', basis: 'observed', label: 'x', lat: 33.4, lon: -112, t: T, props: {} }]);
    run = new Runner(feed, store, null, {}); reply = ok(report()); run.start(); await go(10); expect(asked.map((a) => a.url)).toEqual([REPORTS]); expect([...store.entities.keys()]).toEqual([ID]); expect(state()).toBe('current');
  });
  it('one part that does not answer takes nothing away: its last readings stay and grow old', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {}); const both = (url: string) => new Response(JSON.stringify(url === REPORTS ? [report()] : { features: [answer(Date.now())] })); reply = both; run.start(); await go(10);
    reply = (url) => (url === REPORTS ? new Response('down', { status: 503 }) : both(url)); await go(3 * H); expect(entity()?.t).toBe(T); expect(state()).toBe('old'); expect(store.health.get('nws-observations')!.state).toBe('ok'); expect(Date.now() - store.entities.get('nws-observations:SRP33')!.t).toBeLessThan(15 * MIN);
    reply = (url) => (url === REPORTS ? new Response(JSON.stringify([report('KPHX', Date.now())])) : new Response('down', { status: 503 })); await go(15 * MIN); expect(state()).toBe('current');
  });
  it('has a source record', () => expect(loadRegistry().find((r) => r.id === feed.id)).toMatchObject({ status: 'integrated', adapter: 'cities/phoenix/adapters/env/observations.ts', license: expect.stringMatching(/public domain/i) }));
});
