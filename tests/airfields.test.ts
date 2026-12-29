import { describe, expect, it } from 'vitest';
import { hoursOn, lightsOf, type Airfield } from '../shared/airfields.ts';
import { atStands, loadStands, Standing, type Stand } from '../server/src/adapters/air/_stands.ts';
import { parked } from '../web/src/live/fleet.ts';

const at = { line: [[33, -112], [33, -111.9]] as Airfield['line'], r: 500 };
describe('runway lights', () => {
  const week: Airfield = { ...at, name: 'Week', open: [{ days: [1, 2, 3, 4, 5], from: '06:00', to: '20:30' }, { days: [0, 6], from: '07:00', to: '19:00' }], then: 'pilot' };
  it('go by the hours of the day of the week', () => { expect(lightsOf(week, 1, 20.4, '12-28')).toEqual({ level: 1, state: 'open' }); expect(lightsOf(week, 1, 20.5, '12-28')).toEqual({ level: 0, state: 'pilot' }); expect(lightsOf(week, 0, 19.5, '12-27').level).toBe(0); expect(lightsOf(week, 0, 6.5, '12-27').level).toBe(0); });
  it('are on all night where nobody closes', () => { expect(lightsOf({ ...at, name: 'Always' }, 3, 3, '01-01')).toEqual({ level: 1, state: 'open' }); expect(lightsOf({ ...at, name: 'On', open: [{ from: '06:00', to: '24:00' }], then: 'on' }, 3, 0.5, '01-01')).toEqual({ level: 1, state: 'on' }); expect(lightsOf({ ...at, name: 'On', open: [{ from: '06:00', to: '24:00' }], then: 'off' }, 3, 23.99, '01-01').level).toBe(1); });
  it('are off when closed, on a day without hours, and where only pilots light them', () => { const base: Airfield = { ...at, name: 'Base', open: [{ days: [1], from: '06:30', to: '22:30' }] }; expect(lightsOf(base, 6, 12, '01-02')).toEqual({ level: 0, state: 'off' }); expect(lightsOf({ ...at, name: 'Strip', open: [], then: 'pilot' }, 1, 21, '01-01')).toEqual({ level: 0, state: 'pilot' }); });
  it('keep a season of their own', () => { const f: Airfield = { ...at, name: 'Season', open: [{ season: ['05-15', '08-15'], from: '05:30', to: '21:00' }, { from: '06:00', to: '21:00' }], then: 'low' }; expect(lightsOf(f, 2, 5.6, '06-01').level).toBe(1); expect(lightsOf(f, 2, 5.6, '08-16').level).toBeCloseTo(0.35); expect(hoursOn(f, 2, '06-01')).toHaveLength(1); });
});
describe('planes at the gates', () => {
  const M = 1 / 111132, E = 1 / (111320 * Math.cos((33.4 * Math.PI) / 180)), A: Stand = ['A1', 33.4, -112, 0], B: Stand = ['A3', 33.4, -112 + 40 * E, 0];
  const plane = (id: string, e: number, n: number, o = {}) => ({ id, lat: 33.4 + n * M, lon: -112 + e * E, ...o });
  it('stand where they are heard to be, give or take some metres', () => { const m = atStands([plane('a', 3, -8, { hdg: 5 }), plane('b', 44, 2)], [A, B]); expect(m.get('a')).toEqual({ stand: A, gate: 'A1' }); expect(m.get('b')?.stand).toBe(B); });
  it('are at one of two where it could be either, unless the other is taken', () => { expect(atStands([plane('a', 18.5, -4)], [A, B]).get('a')?.gate).toBe('A1'); const C: Stand = ['A2', 33.4, -112 + 30 * E, 0]; expect(atStands([plane('a', 14, -4)], [A, C]).get('a')).toEqual({ stand: A, gate: 'A1 or A2' }); expect(atStands([plane('a', 14, -4), plane('c', 31, -4)], [A, C]).get('a')?.gate).toBe('A1'); });
  it('are where they are heard on average, until they move', () => { const s = new Standing(); let p = s.see(plane('a', 0, 0), 0); for (const e of [18, -18, 20, -20]) p = s.see(plane('a', e, 0), 0); expect((p.lon + 112) / E).toBeCloseTo(0); expect(s.see(plane('a', 9, 0, { speed: 3 }), 0).lon).toBeCloseTo(-112 + 9 * E); expect((s.see(plane('a', 9, 0), 0).lon + 112) / E).toBeCloseTo(9); expect((s.see(plane('a', 90, 0), 0).lon + 112) / E).toBeCloseTo(90); });
  it('are at none while they move, turn away, or are out on the apron', () => expect(atStands([plane('a', 0, -4, { speed: 2 }), plane('b', 0, -4, { hdg: 180 }), plane('c', 0, -60), plane('d', 20, -4)], [A, B]).size).toBe(0));
  it('never share one', () => { const m = atStands([plane('far', 8, -10), plane('near', 1, -4)], [A]); expect([...m.keys()]).toEqual(['near']); });
  it('have the nose at the gate, however large they are drawn', () => { for (const k of [1, 3]) { const [x, z] = parked(100, 200, 90, 40, k); expect(x + 20 * k).toBeCloseTo(105); expect(z).toBeCloseTo(200); } expect(parked(0, 0, 0, 40)[1]).toBeCloseTo(15); });
  it('need a list, and a city without one has none', () => expect(loadStands('/nowhere/stands.json')).toEqual([]));
});
