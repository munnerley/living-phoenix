import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Db } from '../../../server/src/core/db.ts';
import { Runner } from '../../../server/src/core/runtime.ts';
import { Store } from '../../../server/src/core/store.ts';
import { loadAdapters, loadRegistry } from '../../../server/src/core/load.ts';
import feed, { clouds, coverAt, report } from '../adapters/env/weather.ts';

const T = Date.parse('2026-12-28T17:51:00Z'), MIN = 60e3, H = 60 * MIN;
/** What aviationweather.gov sent for Sky Harbor on 28 December 2026, less the parts the map does not read. */
const metar = (sky = [['FEW', 12000], ['FEW', 27000]] as [string, number?][], t = T) => ({ icaoId: 'KPHX', obsTime: t / 1000, rawOb: 'METAR KPHX 281751Z 15003KT 10SM FEW120 FEW270 17/M09 A3011', clouds: sky.map(([cover, base]) => ({ cover, base })), cover: 'FEW' });
/** And the Weather Service's hourly sky cover for downtown, issued at 17:07 that day. */
const HOURS = [{ validTime: '2026-12-28T14:00:00+00:00/PT3H', value: 2 }, { validTime: '2026-12-28T17:00:00+00:00/PT1H', value: 16 }, { validTime: '2026-12-28T18:00:00+00:00/PT1H', value: 22 }, { validTime: '2026-12-28T19:00:00+00:00/PT1H', value: 54 }];
const now = T + 17 * MIN, seen = (sky?: [string, number?][], t?: number) => report([metar(sky, t)], now);

describe('cloud over Phoenix: reading the two reports', () => {
  it('reads the layers Sky Harbor reports, with their heights', () => expect(seen()).toEqual({ t: T, low: 0, mid: 0.19, high: 0.19 }));
  it('takes a clear report as clear below, and says nothing of what the instrument cannot see', () => expect(report([{ ...metar([]), cover: 'CLR' }], now)).toEqual({ t: T, low: 0, mid: 0, high: undefined }));
  it('takes the thickest layer at each height, and a hidden sky as a full low one', () => { expect(seen([['SCT', 2500], ['BKN', 5000], ['OVC', 9000]])).toMatchObject({ low: 0.75, mid: 1 }); expect(seen([['OVX']])).toMatchObject({ low: 1 }); });
  it('has no use for a report that is too old, not yet due, or not there', () => { expect(seen(undefined, now - 101 * MIN)).toBeUndefined(); expect(seen(undefined, now + 11 * MIN)).toBeUndefined(); for (const x of [[], null, {}, [{}], [{ ...metar([]), cover: undefined }]]) expect(report(x, now)).toBeUndefined(); });
  it('finds the hour the forecast is for', () => { expect(coverAt(HOURS, now)).toBe(0.22); expect(coverAt(HOURS, T - 2 * H)).toBe(0.02); expect(coverAt(HOURS, T + 9 * H)).toBeUndefined(); expect(coverAt([{ validTime: 'soon', value: 4 }, { validTime: HOURS[2].validTime, value: null }], now)).toBeUndefined(); });
});

describe('cloud over Phoenix: which report is believed', () => {
  const model = { cloud: 0.95, cloudLow: 0, cloudMid: 0, cloudHigh: 0.95 };
  it('believes the observer who reported the high cloud', () => expect(clouds(seen(), 0.54, model)).toEqual({ cloud: 0.19, cloudLow: 0, cloudMid: 0.19, cloudHigh: 0.19 }));
  it('fills in high cloud from the Weather Service when the airport reports none', () => { const o = report([{ ...metar([]), cover: 'CLR' }], now); expect(clouds(o, 0.75, model)).toEqual({ cloud: 0.75, cloudLow: 0, cloudMid: 0, cloudHigh: 0.75 }); expect(clouds(seen([['BKN', 4000]]), 0.5, model)).toEqual({ cloud: 0.75, cloudLow: 0.75, cloudMid: 0, cloudHigh: 0 }); });
  it('keeps to the Weather Service without the airport, and to the model without either', () => { expect(clouds(undefined, 0.22, model)).toEqual({ cloud: 0.22, cloudLow: 0, cloudMid: 0, cloudHigh: 0.22 }); expect(clouds(undefined, 0.22, { cloud: 0.9, cloudLow: 0.9, cloudMid: 0.1, cloudHigh: 0 })).toEqual({ cloud: 0.22, cloudLow: 0.22, cloudMid: 0.1, cloudHigh: 0 }); expect(clouds(undefined, undefined, model)).toEqual(model); });
});

/** The feed run by the server's own scheduler against made-up answers. */
describe('cloud over Phoenix: the feed', () => {
  let store: Store, run: Runner, asked: string[], down: RegExp, sky: unknown;
  const om = { current: { time: T / 1000, interval: 900, temperature_2m: 19.1, visibility: 60000, cloud_cover: 95, cloud_cover_low: 0, cloud_cover_mid: 0, cloud_cover_high: 95, precipitation: 0, weather_code: 3, is_day: 1 } };
  const value = () => store.envs.get('weather')?.value as any;
  beforeEach(() => {
    vi.useFakeTimers({ now }); vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); asked = []; down = /^$/; sky = [metar()];
    vi.stubGlobal('fetch', async (url: string) => { asked.push(url); return down.test(url) ? new Response('', { status: 500 }) : new Response(JSON.stringify(/open-meteo/.test(url) ? om : /aviationweather/.test(url) ? sky : { properties: { skyCover: { uom: 'wmoUnit:percent', values: HOURS } } }), { status: 200 }); });
    store = new Store(); run = new Runner(feed, store, new Db(':memory:'), {});
  });
  afterEach(() => { run.stop(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const start = async () => { run.start(); await vi.advanceTimersByTimeAsync(10); };

  it('gives the reported cloud, in words too, and keeps the rest of the model', async () => { await start(); expect(value()).toMatchObject({ tempC: 19.1, cloud: 0.19, cloudLow: 0, cloudHigh: 0.19, wx: 'clear', text: 'Clear' }); expect(value().sources.join()).toMatch(/Open-Meteo.*Sky Harbor/); });
  it('goes on without the airport, and without the Weather Service', async () => { down = /aviationweather/; await start(); expect(value()).toMatchObject({ cloud: 0.22, cloudHigh: 0.22 }); expect(store.health.get('weather-now')?.state).toBe('ok'); });
  it('keeps a report that is still good through a failed answer, and drops it once it is old', async () => { await start(); expect(value().cloud).toBe(0.19); down = /aviationweather/; await vi.advanceTimersByTimeAsync(11 * MIN); expect(value().cloud).toBe(0.19); /* it is too old 83 minutes in; the next poll is at most 11 later */ await vi.advanceTimersByTimeAsync(85 * MIN); expect(value().cloud).toBe(0.54); });
  it('falls back to the model when neither answers', async () => { down = /weather\.gov/; await start(); expect(value()).toMatchObject({ cloud: 0.95, wx: 'cloudy' }); });
  it('never calls rain clear', async () => { om.current.weather_code = 61; try { await start(); expect(value()).toMatchObject({ wx: 'rain', text: 'Rain', cloud: 0.19 }); } finally { om.current.weather_code = 3; } });
  it('replaces the feed that works anywhere, and has a record of its own', async () => { const a = (await loadAdapters(/^weather-now$/)); expect(a).toHaveLength(1); expect(a[0]).toBe(feed); const r = loadRegistry().filter((x) => x.id === 'weather-now'); expect(r).toHaveLength(1); expect(r[0].adapter).toBe('cities/phoenix/adapters/env/weather.ts'); });
});
