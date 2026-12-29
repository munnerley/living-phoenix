import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Db } from '../../../server/src/core/db.ts';
import { loadAdapters, loadRegistry } from '../../../server/src/core/load.ts';
import { Runner } from '../../../server/src/core/runtime.ts';
import { Store } from '../../../server/src/core/store.ts';
import { inBounds } from '../../../shared/model.ts';
import { layerOfEntity, layerOfEvent } from '../../../web/src/live/layers.ts';
import { rowsOf } from '../adapters/roads/_arcgis.ts';
import stations, { spoken, stationEntities } from '../adapters/transit/stations.ts';
import { matchVenue, VENUES } from '../adapters/culture/_venues.ts';
import venues from '../adapters/culture/venues.ts';
import asu, { asuEvents, buildings, kindOf, when } from '../adapters/culture/asu-events.ts';
import art, { artworks } from '../adapters/culture/tempe-art.ts';
import ev, { chargers } from '../adapters/roads/ev.ts';
import meters, { meterBlocks } from '../adapters/roads/meters.ts';
import counts, { phoenixCounts, tempeCounts } from '../adapters/roads/counts.ts';
import crashes, { crashEvents } from '../adapters/roads/tempe-crashes.ts';
import fire, { calls, fireEvents, parse, placeBlock, placeCorner, say } from '../adapters/civic/phoenix-fire.ts';

const now = Date.parse('2026-12-28T20:00:00Z'), H = 3600e3, DAY = 24 * H, az = (s: string) => Date.parse(s + '-07:00');
const list = (attributes: object, geometry: object = { x: -112.07, y: 33.45 }) => ({ features: [{ attributes, geometry }] });
const city = (f: string) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));

describe('stations and venues', () => {
  it('says a station as a rider would', () => expect(['Downtown Phx Hub/1st Ave', 'Sunnyslope TC'].map(spoken)).toEqual(['Downtown Phoenix Hub & 1st Ave', 'Sunnyslope Transit Center']));
  it('gives a rail station its lines, and calls the others bus stations', () => {
    const [a, b] = stationEntities({ lines: { A: { name: 'Valley Metro Rail', color: '#123456' } }, stations: [{ name: 'A/B', at: [33.45, -112.07], lines: ['A'] }, { name: 'Metro TC', at: [33.5, -112.1], lines: [] }] });
    expect(a).toMatchObject({ kind: 'station', label: 'A & B', props: { lines: ['A'], names: ['Rail'], color: '#123456' } }); expect(b.props).toEqual({ lines: ['bus'], names: ['Bus station'] });
    // the page would say "no departures predicted" of a stop that nobody is asked about
    expect(a.props.stopId).toBeUndefined();
  });
  it('has every station and venue once and on the map', () => {
    const s = stationEntities(city('stations.json')); expect(s.length).toBeGreaterThan(80); expect(new Set(s.map((x) => x.id)).size).toBe(s.length); expect(new Set(VENUES.map((v) => v.key)).size).toBe(VENUES.length);
    for (const x of [...s, ...VENUES]) expect(inBounds(x.lat, x.lon), JSON.stringify(x)).toBe(true);
  });
  it('knows a venue by its name, and guesses nothing from an address', () => { expect(matchVenue('Harry Wood Gallery')?.key).toBe('harry-wood'); for (const s of ['', '123 Van Buren St', 'Room 101', 'Somewhere else']) expect(matchVenue(s), s).toBeUndefined(); });
});

describe('ASU events', () => {
  const known = buildings([{ name: 'ASU Hayden Library', at: [33.4191, -111.9347] }, { name: 'Student Union', at: [33.4179, -111.9345] }]);
  const node = (o = {}) => ({ node: { nid: '1', title: 'Winter Exhibition', campus: 'Tempe campus', locations: 'Harry Wood Gallery', start_date: 'Dec 29 2026 - 9:00am', end_date: 'Dec 29 2026 - 3:00pm', event_types: 'Exhibit, Exhibition', audiences: 'For staff|For the community', alias: 'https://asuevents.asu.edu/event/x', venue_state: 'AZ', contactname: 'Pat Example', email: 'pat@example.com', phone: '602-555-0100', full_body: 'Call Pat', ...o } });
  const read = (...o: object[]) => asuEvents({ nodes: o.map(node) }, known, now);
  it('reads the clock as Phoenix time', () => { expect(when('Dec 29 2026 - 9:00am')).toBe(az('2026-12-29T09:00')); expect(when('Jan 2 2027 - 12:30pm')).toBe(az('2027-01-02T12:30')); expect(when('Jan 2 2027 - 12:05am')).toBe(az('2027-01-02T00:05')); for (const s of ['', null, 'soon', 'Foo 2 2027']) expect(when(s)).toBeUndefined(); });
  it('tells what kind of event it is', () => expect([[['Sports'], 'x'], [['Performance'], 'Jazz band'], [['Performance'], 'A Play'], [['Exhibition'], 'x'], [['Lecture'], 'x'], [['Film'], 'x'], [[], 'x']].map(([t, n]) => kindOf(t as string[], n as string))).toEqual(['sports', 'concert', 'theater', 'museum', 'lecture', 'film', 'university']));
  it('stands at its venue, or at a building of the campus, or nowhere', () => {
    expect(read({})[0]).toMatchObject({ kind: 'museum', basis: 'scheduled', title: 'Winter Exhibition', start: az('2026-12-29T09:00'), end: az('2026-12-29T15:00'), lat: matchVenue('Harry Wood Gallery')!.lat, props: { venue: 'harry-wood', host: 'Arizona State University' } });
    expect(read({ locations: 'Hayden Library, room 2' })[0]).toMatchObject({ lat: 33.4191, place: 'Hayden Library, room 2' }); const lost = read({ locations: 'Student Union' })[0]; expect(lost).toBeDefined(); expect(lost.lat).toBeUndefined();
  });
  it('carries no contact and no description', () => expect(JSON.stringify(read({}))).not.toMatch(/Pat|example\.com|555/));
  it('leaves out what is over, private, online, called off, or somewhere else', () => { for (const o of [{ start_date: 'Dec 1 2026 - 9:00am', end_date: 'Dec 1 2026 - 3:00pm' }, { start_date: 'Jun 1 2027 - 9:00am', end_date: '' }, { audiences: 'For staff' }, { campus: 'Online event' }, { locations: 'Zoom' }, { venue_state: 'WI' }, { title: 'Canceled: Winter Exhibition' }, { title: '' }]) expect(read(o), JSON.stringify(o)).toEqual([]); });
  it('shows a home game once, and none played elsewhere', () => {
    const arena = VENUES.find((v) => v.kind === 'arena' || v.kind === 'stadium')!, game = { title: 'Basketball vs Visitors', event_types: 'Game', locations: arena.name };
    expect(read(game, { ...game, nid: '2' })).toMatchObject([{ kind: 'sports', props: { venue: arena.key } }]); expect(read({ ...game, locations: 'Fiserv Forum' })).toEqual([]);
  });
  it('lists an exhibition that is open every day once', () => expect(read({}, { start_date: 'Dec 30 2026 - 9:00am', end_date: 'Dec 30 2026 - 3:00pm' })).toHaveLength(1));
  it('takes an empty calendar, and refuses an answer that is not one', () => { expect(asuEvents({ nodes: [] }, known, now)).toEqual([]); expect(asuEvents({ nodes: [{}, null] }, known, now)).toEqual([]); for (const d of [null, {}, '<html>']) expect(() => asuEvents(d, known, now)).toThrow(); });
});

describe('chargers and meters', () => {
  const s = { id: 7, station_name: 'CITY HALL', latitude: 33.45, longitude: -112.07, date_last_confirmed: '2026-12-01', ev_network: 'Non-Networked', ev_level2_evse_num: 4, ev_dc_fast_num: null, ev_connector_types: ['J1772', 'TESLA'], station_phone: '602-555-0100' };
  it('says what a charger has, and claims nothing about whether it is free', () => { const [e] = chargers({ fuel_stations: [s] }); expect(e).toMatchObject({ kind: 'ev', label: 'City Hall', t: az('2026-12-01T00:00'), props: { level2Chargers: 4, plugs: 'J1772, NACS' } }); expect(Object.keys(e.props)).toEqual(['level2Chargers', 'plugs']); });
  it('does not date one in the future', () => expect(chargers({ fuel_stations: [{ ...s, date_last_confirmed: '2026-12-29' }] }, now)[0].t).toBe(now));
  it('leaves out a charger off the map or with no date, and refuses a broken answer', () => { expect(chargers({ fuel_stations: [{ ...s, latitude: 40 }, { ...s, date_last_confirmed: null }, null] })).toEqual([]); expect(() => chargers({ errors: ['over the limit'] })).toThrow(); });
  const m = (o = {}) => rowsOf(list({ RateTimeLimits: '$1.50/hr 2hr', Status: 'Active', HC_METER: 'N', BIKERACK: 'N', StreetAddress: '776 N 1ST ST', ...o }));
  it('makes one marker of the meters along one side of a block', () => {
    const l = meterBlocks([...m(), ...m({ StreetAddress: '702 N 1ST ST', HC_METER: 'Y' }), ...m({ StreetAddress: '701 N 1ST ST' }), ...m({ Status: 'Removed' }), ...m({ BIKERACK: 'Y' }), ...m({ StreetAddress: null })], now);
    expect(l).toHaveLength(2); expect(l[0]).toMatchObject({ kind: 'parking', label: 'Parking meters, 700 block of N 1st St', props: { meters: 2, rate: '$1.50/hr 2hr', accessible: 1 } }); expect(meterBlocks([])).toEqual([]);
  });
});

describe('traffic counts', () => {
  const row = (o = {}, x = -112.07) => rowsOf(list({ ID: 1, STREET: '7TH AVE', CROSSSTREET: 'MCDOWELL RD', COUNTDATE: az('2025-03-04T00:00'), VOLUME: 10000, DIRECTION: 'NB', ...o }, { x, y: 33.45 }));
  it('adds the directions of the newest count, and calls it history', () => { const l = phoenixCounts([...row(), ...row({ DIRECTION: 'SB', VOLUME: 12000 }), ...row({ ID: 0, COUNTDATE: az('2022-03-04T00:00'), VOLUME: 5 })], now); expect(l).toHaveLength(1); expect(l[0]).toMatchObject({ basis: 'historical', label: '7th Ave at McDowell Rd', props: { counted: '2025-03-04', readings: [{ name: 'Vehicles', value: '22,000', unit: 'a day' }, { name: 'Northbound', value: '10,000' }, { name: 'Southbound', value: '12,000' }] } }); });
  it('leaves out old counts, empty ones and ones to come', () => { for (const o of [{ COUNTDATE: az('2015-01-01T00:00') }, { COUNTDATE: now + DAY }, { VOLUME: 0 }, { STREET: null }]) expect(phoenixCounts(row(o), now)).toEqual([]); });
  it('joins Tempe’s two tables by the name of the site', () => {
    const p = { features: [{ attributes: { site_name: 'S1', latitude: 33.41, longitude: -111.93 } }] }, d = { site_name: 'S1', street_name: 'RURAL RD', street_from: 'BROADWAY RD', street_to: 'SOUTHERN AVE', study_date_one: az('2025-01-01T00:00'), direction_one: 'NB', direction_one_adt: 100, direction_two: 'SB', direction_two_adt: null };
    expect(tempeCounts(p, { features: [{ attributes: d }, { attributes: { ...d, site_name: 'S2' } }] })).toMatchObject([{ label: 'Rural Rd, Broadway Rd to Southern Ave', props: { readings: [{ name: 'Northbound', value: '100' }] } }]);
    expect(tempeCounts({ features: [] }, { features: [] })).toEqual([]); expect(() => tempeCounts({ error: {} }, p)).toThrow();
  });
});

describe('Tempe crashes', () => {
  const row = (o = {}, g?: object) => list({ Incidentid: 9, DateTime: Date.parse('2026-05-02T17:47:00Z'), StreetName: 'McClintock Dr', CrossStreet: 'Warner Rd', Injuryseverity: 'No Injury', Collisionmanner: 'Rear End', Lightcondition: 'Daylight', Unittype_One: 'Driver', Unittype_Two: 'Driver', Age_Drv1: 41, ...o }, g ?? { x: -111.909135, y: 33.396666 });
  it('blurs the place and the hour, and says nothing of the drivers', () => {
    const [e] = crashEvents(row(), now); expect(e).toMatchObject({ kind: 'crash', basis: 'historical', title: 'Vehicle crash, McClintock Dr near Warner Rd', lat: 33.397, lon: -111.909, t: az('2026-05-02T17:00'), props: { approx: true, collision: 'Rear End', injuries: 'None reported' } });
    expect(JSON.stringify(e)).not.toMatch(/41|age/i);
  });
  it('names a walker or a cyclist by what they were, no more', () => { expect(crashEvents(row({ Unittype_Two: 'Pedestrian' }), now)[0].title).toMatch(/^Crash involving a pedestrian/); expect(crashEvents(row({ Unittype_Two: 'Pedalcyclist' }), now)[0].title).toMatch(/^Crash involving a cyclist/); });
  it('leaves out one with no place or date, and refuses a broken answer', () => { expect(crashEvents(row({}, { x: 0, y: 0 }), now)).toEqual([]); expect(crashEvents(row({ DateTime: null }), now)).toEqual([]); expect(crashEvents({ features: [] }, now)).toEqual([]); expect(() => crashEvents({ error: { message: 'no' } }, now)).toThrow(/no/); });
});

describe('Tempe art', () => {
  const a = { OBJECTID: 3, Category: 'Neighborhood Art', Artwork_Title: 'Wind Song', Current_Status: 'Active', Artwork_Date: '2004', Artist_s_: 'A. Maker', Website: 'http://x.example' };
  it('credits the artist, and keeps only works still there', () => { expect(artworks(list(a), now)[0]).toMatchObject({ kind: 'art', label: 'Wind Song', props: { artist: 'A. Maker', year: 2004 } }); expect(artworks(list(a), now)[0].props.url).toBeUndefined(); for (const o of [{ Current_Status: 'Removed' }, { Artwork_Title: null }]) expect(artworks(list({ ...a, ...o }), now)).toEqual([]); expect(() => artworks({}, now)).toThrow(); });
});

describe('Phoenix fire calls', () => {
  const call = (o = {}) => ({ INCIDENT: 'F1', REPORTED: '12/27/2026 11:59:47 AM', INCIDENT_ADDRESS: '29XX W AUGUSTA AV', NATURE_TEXT: 'house fire', CATEGORY: 'FIRE', ...o });
  it('keeps fires, smoke and spills that are a day old', () => { expect(calls([call()], now)).toEqual([{ id: 'F1', t: az('2026-12-27T11:59'), what: 'House fire', address: '29XX W AUGUSTA AV' }]); });
  it('leaves out newer, older, medical and false calls', () => { for (const o of [{ REPORTED: '12/28/2026 11:00:00 AM' }, { REPORTED: '12/1/2026 11:00:00 AM' }, { REPORTED: 'x' }, { CATEGORY: 'ALS' }, { NATURE_TEXT: 'check fire reported out' }, { NATURE_TEXT: 'mountain rescue' }, { NATURE_TEXT: ' ' }]) expect(calls([call(o)], now), JSON.stringify(o)).toEqual([]); expect(calls([null], now)).toEqual([]); });
  it('reads a block and a corner, and nothing else', () => { expect(say(parse('42XX N 27TH AV')!)).toBe('4200 block of N 27th Ave'); expect(say(parse('N 23RD AV/W THUNDERBIRD RD')!)).toBe('N 23rd Ave & W Thunderbird Rd'); for (const s of ['', 'I17 NB/W BELL RD', '101 MILEPOST 5']) expect(parse(s), s).toBeUndefined(); });
  it('finds both in the city’s street map', () => {
    const block = rowsOf(list({ STREETPRE: 'W', STREETNAME: 'AUGUSTA', STREETTYPE: 'AVE', LTFROMADD: 2901, LTTOADD: 2909, RTFROMADD: 2900, RTTOADD: 2908 })), corner = rowsOf(list({ DIR1: 'E', STREET1: 'COLTER ST', DIR2: 'N', STREET2: '18TH ST' }));
    expect(placeBlock(parse('29XX W AUGUSTA AV') as any, block)).toEqual([33.45, -112.07]); for (const s of ['30XX W AUGUSTA AV', '29XX E AUGUSTA AV', '29XX W AUGUSTA ST']) expect(placeBlock(parse(s) as any, block), s).toBeUndefined();
    expect(placeCorner(parse('N 18TH ST/E COLTER ST') as any, corner)).toEqual([33.45, -112.07]); expect(placeCorner(parse('N 19TH ST/E COLTER ST') as any, corner)).toBeUndefined();
  });
  it('shows only a call it can place, and marks the place as rough', () => { const l = calls([call(), call({ INCIDENT: 'F2', INCIDENT_ADDRESS: '1XX N NOWHERE ST' })], now); expect(fireEvents(l, new Map([['29XX W AUGUSTA AV', [33.45, -112.07]]]), now)).toMatchObject([{ kind: 'fire-report', title: 'House fire, 2900 block of W Augusta Ave', props: { approx: true } }]); });
});

describe('the feeds, run by the server', () => {
  const all = [stations, venues, asu, ev, meters, counts, crashes, art, fire].flat() as any[];
  let store: Store, run: Runner | undefined, asked: { u: URL; h: any }[], body: (u: URL) => unknown;
  beforeEach(() => { vi.useFakeTimers({ now }); for (const k of ['warn', 'log', 'error'] as const) vi.spyOn(console, k).mockImplementation(() => {}); asked = []; store = new Store(); vi.stubGlobal('fetch', async (u: string, o: any) => { asked.push({ u: new URL(u), h: new Headers(o?.headers) }); return new Response(JSON.stringify(body(new URL(u)))); }); });
  afterEach(() => { run?.stop(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const start = async (f: any, env = {}) => { run = new Runner(f, store, new Db(':memory:'), env); run.start(); await vi.advanceTimersByTimeAsync(50); const h = store.health.get(f.id)?.state; run.stop(); return h; };

  it('asks for the fields it shows, and never for the people in them', async () => {
    body = (u) => /package_show/.test(u.pathname) ? { result: { resources: [{ id: 'abc', name: 'Calls 2026' }, { id: 'def', name: 'Calls 2025' }] } } : /datastore/.test(u.pathname) ? { result: { records: [] } } : list({ DateTime: now - 200 * DAY });
    for (const f of [meters, ...(counts as any[]), crashes, art, fire]) await start(f); expect(asked.length).toBeGreaterThan(7);
    for (const { u } of asked) { const f = u.searchParams.get('outFields') ?? u.searchParams.get('fields'); if (f == null) continue; expect(f).toMatch(/\w/); expect(f, u.href).not.toMatch(/\*|age|gender|violation|alcohol|drug|phone|email|contact/i); }
    const f = asked.filter(({ u }) => /datastore/.test(u.pathname)); expect(f).toHaveLength(2); for (const { u } of f) expect(JSON.parse(u.searchParams.get('filters')!)).toEqual({ CATEGORY: ['FIRE', 'SPECIAL OPS'] });
  });
  it('keeps the charger key out of the address, and asks once a day', async () => {
    body = () => ({ fuel_stations: [{ id: 1, station_name: 'A', latitude: 33.45, longitude: -112.07, date_last_confirmed: '2026-12-01' }] }); expect(await start(ev, { NREL_API_KEY: 'mine' })).toBe('ok');
    expect(asked).toHaveLength(1); expect(asked[0].u.href).not.toContain('mine'); expect(asked[0].h.get('x-api-key')).toBe('mine');
    run = new Runner(ev as any, store, new Db(':memory:'), {}); run.start(); await vi.advanceTimersByTimeAsync(13 * H); expect(asked).toHaveLength(2); expect(asked[1].h.get('x-api-key')).toBe('DEMO_KEY');
  });
  it('says so when a server answers with something else', async () => { body = () => ({ error: { code: 400, message: 'Failed' } }); for (const f of all.filter((x) => x !== stations && x !== venues)) expect(await start(f), f.id).toBe('error'); });
  it('reads the kept lists without asking anyone', async () => { body = () => ({}); for (const f of [stations, venues]) expect(await start(f)).toBe('ok'); expect(asked).toEqual([]); });
  it('has one feed and one record of each', async () => { const loaded = await loadAdapters(), reg = loadRegistry(); expect(all).toHaveLength(10); for (const { id } of all) { expect(loaded.filter((a) => a.id === id), id).toHaveLength(1); expect(reg.filter((r) => r.id === id && r.status === 'integrated'), id).toHaveLength(1); } });
  it('fills the layers that had nothing', () => {
    const e = (kind: string, source: string) => layerOfEntity({ kind, source } as any)?.id, v = (kind: string) => layerOfEvent({ kind, source: 'x' } as any)?.id;
    expect([e('station', 'valleymetro-stations'), e('venue', 'phoenix-venues'), e('ev', 'afdc-ev'), e('parking', 'phoenix-meters'), e('sensor', 'phoenix-traffic-counts'), e('sensor', 'tempe-traffic-counts'), e('art', 'tempe-public-art')]).toEqual(['stations', 'venues', 'ev', 'ev', 'counters', 'counters', 'art']);
    expect([v('crash'), v('fire-report')]).toEqual(['crashes', 'safety']); expect(['concert', 'theater', 'film', 'museum', 'lecture', 'university', 'sports'].map(v).every(Boolean)).toBe(true);
  });
});
