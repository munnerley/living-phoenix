import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Db } from '../../../server/src/core/db.ts';
import { loadAdapters, loadRegistry } from '../../../server/src/core/load.ts';
import { Runner } from '../../../server/src/core/runtime.ts';
import { Store } from '../../../server/src/core/store.ts';
import { serviceAlerts } from '../../../server/src/adapters/transit/_gtfs.ts';
import { alertEvents } from '../../../server/src/adapters/transit/gtfs-rt.ts';
import { check, CITY } from '../../../shared/city.ts';
import { LAYERS, layer, layerOfEntity, layerOfEvent } from '../../../web/src/live/layers.ts';
import { middle, rowsOf } from '../adapters/roads/_arcgis.ts';
import phoenix, { street, streetEvents } from '../adapters/roads/phoenix-streets.ts';
import mesa, { mesaEvents } from '../adapters/roads/mesa-mtrac.ts';
import permits, { permitEvents } from '../adapters/civic/mesa-permits.ts';

const now = Date.parse('2026-12-28T20:00:00Z'), H = 3600e3, DAY = 24 * H, az = (s: string) => Date.parse(s + '-07:00');
const line = { paths: [[[-112.07, 33.45], [-112.07, 33.46]]] };
const phx = (o: object = {}, geometry: object = line) => rowsOf({ features: [{ geometry, attributes: { OnStreet: '7TH AVE', FromStreet: 'MCDOWELL RD', ToStreet: 'PALM LN', StartTime: null, EndTime: null, RestrictionType: 'Street', WorkType: 'BO,TR', ClosureType: 'Full', LanesMaintained: 'NONE', TRACSPermit: 'C-26-1', StartDate: '2026-12-18', EndDate: '2027-01-01', ...o } }] });
const one = (o?: object, g?: object) => streetEvents(phx(o, g), now)[0];

describe('Phoenix street restrictions', () => {
  it('writes a street name as its sign does', () => expect(['MCDOWELL RD', '3RD ST', 'N/B 7TH AVE'].map(street)).toEqual(['McDowell Rd', '3rd St', 'N/B 7th Ave']));
  it('shows a full closure as a closure, along its street, to the end of its last day', () => expect(one()).toMatchObject({ kind: 'road-closure', basis: 'scheduled', severity: 1, title: '7th Ave closed from McDowell Rd to Palm Ln', start: az('2026-12-18T00:00'), end: az('2027-01-01T23:59'), lat: expect.closeTo(33.455), props: { work: 'BO,TR', lanesKeptOpen: 'NONE', path: [[33.45, -112.07], [33.46, -112.07]] } }));
  it('shows lanes taken as street work, and an event as an event', () => { expect(one({ ClosureType: 'Partial' })).toMatchObject({ kind: 'construction', severity: 0, title: '7th Ave partly restricted from McDowell Rd to Palm Ln' }); expect(one({ ClosureType: 'Partial', WorkType: 'SPECIAL EVENT' }).kind).toBe('traffic'); });
  it('reads the times of day, and midnight as the end of the day', () => { const d = { StartDate: '2027-01-02', EndDate: '2027-01-02', StartTime: '8:30AM' }; expect(one({ ...d, EndTime: '4:00PM' })).toMatchObject({ start: az('2027-01-02T08:30'), end: az('2027-01-02T16:00') }); expect(one({ ...d, EndTime: '12:00AM' }).end).toBe(az('2027-01-02T23:59')); });
  it('reads the corners, whose fields are spelled another way', () => expect(streetEvents(rowsOf({ features: [{ geometry: { x: -112.01, y: 33.5 }, attributes: { CrossStreet1: '32ND ST', CrossStreet2: 'MEADOWBROOK AVE', restrictiontype: 'Street', closuretype: 'Partial', startdate: '2026-12-28', enddate: '2026-12-29' } }] }), now)[0]).toMatchObject({ title: '32nd St & Meadowbrook Ave partly restricted', lat: 33.5, lon: -112.01 }));
  it('leaves out what is over, undated, backwards, off the map, or not about the street', () => { for (const o of [{ EndDate: '2026-12-27' }, { StartDate: null }, { StartDate: '2027-02-01' }, { RestrictionType: 'Meter' }, { OnStreet: '' }]) expect(one(o)).toBeUndefined(); expect(phx({}, { x: -110, y: 32 })).toEqual([]); });
  it('keeps every street of a permit that covers several, and removes telephone numbers', () => { const e = streetEvents([...phx(), ...phx({ OnStreet: '3RD AVE' })], now); expect(new Set(e.map((x) => x.id)).size).toBe(2); expect(one({ WorkType: 'PAVING call 602-555-0100' }).props.work).toBe('PAVING call [phone]'); });
  it('shows two permits for the same closure once, with both numbers', () => { const e = streetEvents([...phx(), ...phx({ TRACSPermit: 'C-26-2' })], now); expect(e).toHaveLength(1); expect(e[0].props.permit).toBe('C-26-1, C-26-2'); });
  it('does not join the parts of a broken line', () => { const g = { paths: [line.paths[0], [[-112.08, 33.45], [-112.08, 33.451]]] }; expect(one({}, g).props).toMatchObject({ paths: [expect.any(Array), expect.any(Array)] }); expect(one({}, g).props.path).toBeUndefined(); });
  it('finds the middle by length, not by the number of bends', () => expect(middle([[33, -112], [33.001, -112], [33.002, -112], [33.01, -112]])[0]).toBeCloseTo(33.005, 6));
});

describe('Mesa street work', () => {
  const row = (o = {}) => mesaEvents(rowsOf({ features: [{ geometry: line, attributes: { OBJECTID: 7, Location: 'Hawes Rd', R_Type: 'Complete Closure', Start_Date: now - DAY, End_Date: now + DAY, Description: 'Full road closure.\n', R_Status: 'Approved', Direction: 'NorthboundSouthbound', ...o } }] }).map((r) => ({ layer: 2, row: r })), now)[0];
  it('tells a closure from other work and from events', () => { expect(row()).toMatchObject({ id: 'mesa-mtrac:2:7', kind: 'road-closure', title: 'Hawes Rd: road closed', detail: 'Full road closure.', place: 'Mesa', props: { direction: 'northbound and southbound' } }); expect(row({ R_Type: 'Steel Plate' })).toMatchObject({ kind: 'construction', title: 'Hawes Rd: steel plate' }); expect(row({ R_Type: 'Special Event' }).kind).toBe('traffic'); });
  it('leaves out what is not approved, over, or only a ban on work', () => { for (const o of [{ R_Status: 'Pending' }, { End_Date: now - H }, { Start_Date: null }, { Description: 'Construction moratorium in place.' }]) expect(row(o)).toBeUndefined(); });
});

describe('Mesa permits', () => {
  const p = { permit_number: 'PMT26-1', issued_date: '2026-12-21T00:00:00.000', status: 'Issued', type_of_work: 'Tenant Improvement (Interior Only)', job_value: '2530334.09', total_square_feet: '30371', latitude: '33.29', longitude: '-111.6' };
  it('reads a permit as a record', () => expect(permitEvents([p], now)[0]).toMatchObject({ kind: 'permit', basis: 'historical', t: az('2026-12-21T00:00'), title: 'Commercial building permit: Tenant Improvement (Interior Only)', props: { issued: '2026-12-21', jobValue: '$2,530,334', area: '30,371 sq ft' } }));
  it('leaves out one with no place, no date, or too old, and does not state a value of nothing', () => { for (const o of [{ latitude: undefined }, { issued_date: null }, { issued_date: '2026-01-01T00:00:00.000' }]) expect(permitEvents([{ ...p, ...o }], now)).toEqual([]); expect(permitEvents([{ ...p, job_value: '0' }], now)[0].props.jobValue).toBeUndefined(); });
});

describe('Valley Metro alerts', () => {
  // four alerts as the feed sent them on 28 December 2026
  const { alerts } = serviceAlerts(readFileSync(new URL('./fixtures/valleymetro-alerts.pb', import.meta.url))), T = Date.parse('2026-12-29T04:00:00Z');
  const stop = (name: string, lon: number) => ({ name, lat: 33.64, lon }), fixed = { routes: { 170: { name: 'Bell Rd', short: '170' } }, stops: { 7139: stop('Van Buren St & 5th Av', -112.08), 1953: stop('16th St & Bethany Home Rd', -112.05), 6296: stop('West', -112.18), 6297: stop('Middle', -112.17), 6313: stop('East', -112.155) } };
  const ev = (t = T) => alertEvents('x', 'Valley Metro', alerts, fixed, t), find = (s: string, t?: number) => ev(t).find((e) => e.title.includes(s));
  it('keeps the wording, and stands at the named stop nearest the middle', () => { expect(alerts).toHaveLength(4); expect(find('Rt. 170')).toMatchObject({ kind: 'transit-alert', basis: 'observed', severity: 1, title: 'Rt. 170 Detour on Bell Rd. between 43rd Ave. and 59th Ave. - Accident', place: 'Middle and 2 more stops', lon: -112.17, props: { route: '170' } }); });
  it('gives no place to an alert for a whole route, or to one of unknown effect', () => { for (const s of ['535 Express', 'Cheers']) { expect(find(s)).toBeDefined(); expect(find(s)!.lat).toBeUndefined(); } });
  it('drops an alert that is over, and has no more to say of an empty feed', () => { expect(find('Rt. 170', T + 2 * DAY)).toBeUndefined(); expect(serviceAlerts(Buffer.alloc(0)).alerts).toEqual([]); expect(() => serviceAlerts(Buffer.from('<html>'))).toThrow(); });
});

describe('the four feeds, run by the server', () => {
  let store: Store, run: Runner, asked: URL[], body: (u: URL) => unknown;
  beforeEach(() => { vi.useFakeTimers({ now }); for (const k of ['warn', 'log'] as const) vi.spyOn(console, k).mockImplementation(() => {}); asked = []; body = () => ({ features: [] }); store = new Store(); vi.stubGlobal('fetch', async (u: string) => { asked.push(new URL(u)); return new Response(JSON.stringify(body(new URL(u)))); }); });
  afterEach(() => { run.stop(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const start = async (f: any) => { run = new Runner(f, store, new Db(':memory:'), {}); run.start(); await vi.advanceTimersByTimeAsync(20); return store.health.get(f.id)?.state; };

  it('never asks for names, contractors or comments, nor for every field', async () => {
    for (const f of [phoenix, mesa, permits]) { body = () => (f === permits ? [] : { features: [] }); expect(await start(f)).toBe('ok'); run.stop(); } expect(asked).toHaveLength(6);
    for (const u of asked) { const f = u.searchParams.get('outFields') ?? u.searchParams.get('$select')!; expect(f).toMatch(/\w,\w/); expect(f).not.toMatch(/\*|customer|contractor|comment|applicant|address|description_of_work/i); }
    for (const u of asked.slice(0, 5)) expect(u.searchParams.get('outFields')!.split(',')).toContain(u.searchParams.get('orderByFields'));
    expect(asked.at(-1)!.searchParams.get('$where')).toContain("permit_type='COM'");
  });
  it('reads on when there is more than one page', async () => { body = (u) => ({ features: phx({ TRACSPermit: 'C-' + u.pathname.split('/').at(-2) + u.searchParams.get('resultOffset') }).map(() => ({ geometry: line, attributes: { OnStreet: '1ST ST', RestrictionType: 'Street', StartDate: '2026-12-28', EndDate: '2026-12-29', TRACSPermit: 'C-' + u.searchParams.get('resultOffset') } })), exceededTransferLimit: u.searchParams.get('resultOffset') === '0' }); await start(phoenix); expect(asked).toHaveLength(4); });
  it('says so when a server answers with an error in place of a list', async () => { body = () => ({ error: { code: 400, message: 'Failed to execute query.' } }); for (const f of [phoenix, mesa, permits]) { expect(await start(f)).toBe('error'); run.stop(); } });
  it('has one feed and one record of each', async () => { for (const id of ['transit-valleymetro-alerts', 'phoenix-streets', 'mesa-mtrac', 'mesa-permits']) { expect(await loadAdapters(new RegExp(`^${id}$`)), id).toHaveLength(1); expect(loadRegistry().filter((r) => r.id === id), id).toHaveLength(1); } run = new Runner(phoenix as any, store, new Db(':memory:'), {}); });
});

describe('layers with no place in the desert', () => {
  const gone = ['sea', 'buoys', 'marine', 'commuter'];
  it('are not in the list, and nothing of theirs is drawn', () => { expect(CITY.without).toEqual(gone); for (const id of gone) { expect(LAYERS.some((l) => l.id === id)).toBe(false); expect(layer(id).on).toBe(false); } expect(layerOfEntity({ kind: 'vessel', source: 'x' } as any)?.on).toBe(false); });
  it('take nothing else with them', () => { expect(layerOfEntity({ kind: 'gauge', source: 'salt-river' } as any)?.id).toBe('river'); expect(['road-closure', 'traffic', 'construction', 'permit', 'transit-alert'].map((kind) => layerOfEvent({ kind, source: 'x' } as any)?.id)).toEqual(['roads', 'roads', 'construction', 'dev', 'transitalerts']); });
  it('are given as a list of names', () => { expect(() => check({ ...CITY, without: 'sea' }, CITY.id)).toThrow(/without/); expect(check({ ...CITY, without: undefined }, CITY.id)).toBeTruthy(); });
});
