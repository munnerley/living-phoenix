import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { pb, tripUpdates } from '../../../server/src/adapters/transit/_gtfs.ts';
import { tripView } from '../../../server/src/adapters/transit/gtfs-rt.ts';
import { check, CITY } from '../../../shared/city.ts';
import { reading, RULES } from '../rules.ts';
import type { Ctx } from '../../../server/src/intel/engine.ts';

const file = readFileSync(new URL('./fixtures/valleymetro-trips.pb', import.meta.url)), trips = tripUpdates(file);
const RAIL = trips.get('24678320')!, BUS = trips.get('24732079')!, EARLY = trips.get('24732410')!, NOW = 1798506730000;
const names = { '764': { name: 'Thomas Rd & 56th St', lat: 33.48, lon: -111.96 }, '9795': { name: 'A station', lat: 33.4, lon: -112 } };

describe('where a bus or train is along its route', () => {
  it('reads each trip’s stops, times and delay, a delay below nothing among them', () => { expect(trips.size).toBe(4); expect(RAIL).toHaveLength(24); expect(BUS[0]).toEqual({ seq: 74, stop: '764', t: 1798506942000, delay: 222 }); expect(EARLY[0].delay).toBe(-63); });
  it('counts from the stop the vehicle is making for, though the agency lists those behind it too', () => { const v = tripView(RAIL, '9795', names, NOW, NOW)!; expect(v.of).toBe(24); expect(v.at).toBeGreaterThan(15); expect(v.stops[0].name).toBe('A station'); expect(v.stops).toHaveLength(24 - v.at! + 1); });
  it('counts a bus’s stops when only those ahead are listed', () => { const v = tripView(BUS, '764', names, NOW, NOW)!; expect(v).toMatchObject({ at: 74, of: 87, delay: 222 }); expect(v.stops[0]).toEqual({ name: 'Thomas Rd & 56th St', t: 1798506942000 }); });
  it('without a stop from the vehicle, starts at the first whose time has not gone by', () => { const v = tripView(RAIL, undefined, {}, NOW, NOW)!; expect(v.stops[0].t!).toBeGreaterThan(NOW - 30e3); });
  it('has nothing for a trip that is over, and no count when stops are not numbered one by one', () => { expect(tripView(RAIL, '9795', names, NOW, NOW + 864e5)).toBeNull(); expect(tripView([], '1', {}, NOW, NOW)).toBeNull(); const v = tripView([{ seq: 10, stop: 'a', t: NOW }, { seq: 20, stop: 'b', t: NOW + 1 }], 'a', {}, NOW, NOW)!; expect(v.at).toBeUndefined(); expect(v.stops[0].name).toBe('Stop a'); });
  it('passes over a stop that will be skipped', () => { const v = tripView([{ seq: 1, stop: 'a', t: NOW, skipped: true }, { seq: 2, stop: 'b', t: NOW + 1 }], 'a', {}, NOW, NOW)!; expect(v.at).toBe(2); });
  it('takes an empty answer for no trips and refuses a broken one', () => { expect(tripUpdates(Buffer.alloc(0)).size).toBe(0); expect(() => tripUpdates(file.subarray(0, 900))).toThrow(); expect(() => pb(Buffer.from([0x12, 0x7f, 1]))).toThrow(); });
});

describe('the trains and terminals in the city file', () => {
  const c = JSON.parse(readFileSync(new URL('../city.json', import.meta.url), 'utf8'));
  it('names every rail line in the feed, as long as they are', () => { expect(CITY.trains!.A.cars * CITY.trains!.A.carM).toBeCloseTo(55.8); expect(CITY.trains!.S.cars).toBe(1); });
  it('puts each airline in one terminal', () => { expect(CITY.airport!.terminals!.by).toMatchObject({ SWA: 'Terminal 4', DAL: 'Terminal 3' }); });
  it('is refused when it makes no sense', () => { expect(() => check({ ...c, trains: { A: { name: 'x', cars: 0, carM: 28 } } }, 'phoenix')).toThrow(/trains/); expect(() => check({ ...c, airport: { ...c.airport, terminals: { by: { swa: '4' }, note: 'x' } } }, 'phoenix')).toThrow(/terminals/); });
});

describe('city activity', () => {
  const run = (o: { env?: any; ev?: any[]; en?: any[] }) => { const out: any[] = [], en = o.en ?? [], ev = o.ev ?? []; const c = { now: NOW, store: { entities: new Map(en.map((e) => [e.id, e])) }, env: (k: string) => o.env?.[k], events: (...k: string[]) => ev.filter((e) => k.includes(e.kind)), entities: (...k: string[]) => en.filter((e) => k.includes(e.kind)), emit: (x: any) => out.push(x) } as unknown as Ctx; for (const r of RULES) r.run(c); return out; };
  const station = (obs: any, t = NOW - 6e5) => ({ id: 'nws-observations:KPHX', kind: 'sensor', source: 'nws-observations', t, lat: 33.4, lon: -112, props: { obs } });
  it('gives Sky Harbor’s temperature, sky and wind, and when it was measured', () => { const o = run({ en: [station({ tempC: 19, windMps: 4.6, windDir: 80, sky: 'Clear' })] })[0]; expect(o.text).toMatch(/^Sky Harbor at \d+:\d\d [AP]M: 66°, clear, wind from the east at 10 mph\.$/); });
  it('says when the sky is the model’s word, and tells calm, variable and gusting wind', () => { expect(reading({ tempC: 19 }, 'Cloudy')).toBe('66°, cloudy by the weather model'); expect(reading({ windMps: 0 })).toBe('calm'); expect(reading({ windMps: 3, windDir: 'variable' })).toContain('no steady direction'); expect(reading({ windMps: 5, windDir: 180, gustMps: 12 })).toContain('gusting to 27 mph'); });
  it('leaves out an old reading, and has nothing to say of an empty city', () => { expect(run({ en: [station({ tempC: 19 }, NOW - 3 * 3600e3)] })).toEqual([]); expect(run({})).toEqual([]); });
  it('tells which way planes land, from the runway', () => { const o = run({ env: { runways: { arrivals: ['25L'], arrivalCounts: { '25L': 9 }, departureCounts: { '25R': 1 }, windowMin: 45 } } })[0]; expect(o.text).toBe('Sky Harbor is landing and taking off toward the west: 9 landings and 1 takeoff seen in the last 45 minutes.'); });
  it('counts only closures in force, and chooses an animal with a picture', () => {
    const shut = (id: string, source: string, start: number) => ({ id, source, kind: 'road-closure', start, end: NOW + 9e6 }), bird = (id: string, t: number, image?: string) => ({ id, kind: 'wildlife', source: 'inaturalist', label: id, t, lat: 1, lon: 1, props: { group: 'Bird', image } });
    const o = run({ ev: [shut('a', 'phoenix-streets', NOW - 1), shut('b', 'mesa-mtrac', NOW - 1), shut('c', 'mesa-mtrac', NOW + 9e5)], en: [bird('Wren', NOW - 1e6), bird('Hawk', NOW - 2e6, 'https://x/1.jpg')] });
    expect(o.find((x) => x.id === 'closures').text).toBe('Streets listed as closed today: 1 in Phoenix and 1 in Mesa.'); expect(o.find((x) => x.id === 'wildlife').text).toMatch(/^Hawk seen in the last hour/);
  });
});
