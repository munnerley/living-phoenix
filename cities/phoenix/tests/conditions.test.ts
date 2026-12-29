import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Entity, SourceHealth } from '../../../shared/model.ts';
import type { StationObs } from '../../../shared/station.ts';
import { CITY } from '../../../shared/city.ts';
import { CITY_DIR } from '../../../server/src/core/load.ts';
import { cityLine, framed, headerWeather, Returns, spoken, stationTopic, whereabouts, type Spot } from '../../../web/src/live/conditions.ts';

const T = Date.parse('2026-12-26T23:51:00Z'), MIN = 60e3, H = 60 * MIN, NOW = T + 23 * MIN;
const OBS: StationObs = { tempC: 19.4, humidity: 15, windMps: 2.1, windDir: 'variable', visibilityM: 16090, sky: 'Clear' };
const station = (t = T, obs: StationObs = OBS): Entity => ({ id: 'nws-observations:KPHX', kind: 'sensor', source: 'nws-observations', basis: 'observed', label: 'Phoenix Sky Harbor International Airport', lat: 33.427799, lon: -112.003465, t, props: { agency: 'National Weather Service', obs, url: 'https://www.weather.gov/wrh/timeseries?site=KPHX' } });
const well = (state: SourceHealth['state'] = 'ok', failures = 0) => ({ id: 'nws-observations', state, failures, entities: 1, events: 0, intervalMs: 600e3 }) as SourceHealth;
const live = (e: Entity[], h?: SourceHealth) => ({ entities: new Map(e.map((x) => [x.id, x])), health: new Map(h ? [[h.id, h]] : []) });
const spot = (o: Partial<Spot> = {}): Spot => ({ lat: 33.4484, lon: -112.074, name: 'Downtown', where: 'Central City, Phoenix', ...o });
const card = (e: Entity[], h?: SourceHealth, s = spot(), now = NOW) => stationTopic(live(e, h)).cards(s, now)[0];
const said = (c: ReturnType<typeof card>) => Object.fromEntries(c.rows);

describe('conditions near a place: a good reading', () => {
  const c = card([station()], well());
  it('gives the measurement in the units of the city', () => { expect(c.state).toBe('current'); expect(c.headline).toBe('67°F'); expect(c.sub).toBe('Clear'); expect(said(c)).toMatchObject({ Humidity: '15%', Wind: '5 mph, from varying directions', Visibility: '10 miles or more' }); });
  it('says who measured it, where, how far away and when, in Phoenix time', () => expect(said(c)).toMatchObject({ Agency: 'National Weather Service', Station: 'Phoenix Sky Harbor International Airport', Distance: '4.3 miles from Downtown', Observed: '4:51 PM MST, 23 min ago' }));
  it('links to the original', () => expect(c.link).toEqual({ url: 'https://www.weather.gov/wrh/timeseries?site=KPHX', text: 'Station page at the National Weather Service' }));
  it('raises no warning', () => expect(c.warning).toBeUndefined());
  it('says the wind is calm, and where it comes from', () => { expect(said(card([station(T, { windMps: 0, windDir: 0 })], well())).Wind).toBe('Calm'); expect(said(card([station(T, { windMps: 4, windDir: 270, gustMps: 9 })], well())).Wind).toBe('9 mph from the west, gusts to 20 mph'); });
  it('leaves what was not reported blank, in words', () => { const d = card([station(T, { sky: 'Clear' })], well()); expect(d.headline).toBe('Temperature not reported'); expect(said(d)).toMatchObject({ Humidity: 'Not reported', Wind: 'Not reported' }); expect(said(d)).not.toHaveProperty('Visibility'); });
  it('tells which day a reading is from when it is not today', () => expect(said(card([station(T - 20 * H)], well(), spot(), T)).Observed).toBe('Fri, Dec 25, 8:51 PM MST, 20 h ago'));
});

describe('conditions near a place: distance and coverage', () => {
  it('says so when the station is far from the place', () => { const c = card([station()], well(), spot({ name: 'Surprise', lat: 33.6292, lon: -112.3679 })); expect(said(c).Distance).toBe('25 miles from Surprise'); expect(c.caution).toMatch(/nearest station/i); expect(card([station()], well()).caution).toBeUndefined(); });
  it('measures no distance when the station itself was picked', () => expect(said(card([station()], well(), spot({ lat: 33.427799, lon: -112.003465, name: 'Phoenix Sky Harbor International Airport' }))).Distance).toBe('At this place'));
  it('gives no reading for a place off the map', () => { const c = card([station()], well(), spot({ name: 'Flagstaff', lat: 35.2, lon: -111.65 })); expect(c.state).toBe('none'); expect(c.headline).toBe('Outside this map'); expect(c.warning).toMatch(/Phoenix and the Valley of the Sun/); expect(c.link).toBeUndefined(); });
});

describe('conditions near a place: more than one station', () => {
  const other = (id: string, lat: number, lon: number, t = T, obs: StationObs = { tempC: 15 }, more = {}): Entity => ({ ...station(t, obs), id: 'nws-observations:' + id, label: id, lat, lon, props: { agency: 'National Weather Service', obs, ...more } });
  const surprise = spot({ name: 'South of Surprise', lat: 33.6, lon: -112.37 }), luke = (t = T, o?: StationObs) => other('Luke', 33.538, -112.38, t, o), perkins = other('Perkins', 33.71, -112.32, T, { tempC: 14 }, { owner: 'Salt River Project' });
  it('takes the nearest', () => { const c = card([station(), luke(), perkins], well(), surprise); expect(said(c).Station).toBe('Luke'); expect(c.headline).toBe('59°F'); expect(c.caution).toBeUndefined(); expect(said(card([station(), luke()], well())).Station).toMatch(/Sky Harbor/); });
  it('passes over one that has gone quiet, and says so', () => { const c = card([station(), luke(T - 7 * H), perkins], well(), surprise); expect(said(c).Station).toBe('Perkins'); expect(c.state).toBe('current'); expect(c.caution).toBe('Luke is nearer, but its last reading is 7 h old.'); });
  it('passes over one without a temperature', () => expect(card([luke(T, { windMps: 3 }), perkins], well(), surprise).caution).toBe('Luke is nearer, but it reports no temperature now.'));
  it('gives the nearest old one where no station is current', () => { const c = card([station(T - 5 * H), luke(T - 7 * H)], well(), surprise); expect(c.state).toBe('old'); expect(said(c).Station).toBe('Luke'); });
  it('says that a distance is rough where the place of the station is rounded', () => expect(said(card([other('Alameda', 33.39, -111.92, T, OBS, { rough: true })], well(), spot({ name: 'Tempe', lat: 33.414, lon: -111.909 }))).Distance).toMatch(/^About 1\.\d miles from Tempe$/));
  it('says who runs a station that is not the service\'s own', () => expect(said(card([perkins], well(), surprise)).Agency).toBe('Salt River Project, by way of the National Weather Service'));
});

describe('conditions near a place: how a place is put in words', () => {
  it('a point on the map and the device itself read as sentences', () => { expect(said(card([station()], well(), spot({ name: 'Point on the map', ref: 'this point' }))).Distance).toBe('4.3 miles from this point'); expect(said(card([station()], well(), spot({ name: 'Your location', ref: 'you' }))).Distance).toBe('4.3 miles from you'); });
  it('tells a screen reader the place, the reading, its age and its distance in one go', () => expect(spoken(spot(), card([station()], well()))).toBe('Downtown, Central City, Phoenix. 67°F, Clear. Observed 4:51 PM MST, 23 min ago, 4.3 miles from Downtown.'));
  it('says the warning before the old numbers', () => expect(spoken(spot(), card([station()], well('error', 3)))).toMatch(/^Downtown, Central City, Phoenix\. The National Weather Service is not answering\..* 67°F/));
  it('says only what is wrong when there is no reading', () => expect(spoken(spot(), card([], well()))).toBe('Downtown, Central City, Phoenix. No reading. No weather station has reported here in the last day.'));
});

describe('keeping the chosen place in sight', () => {
  const at = { x: 1000, z: 2000 }, goal = { dist: 4000, az: 0, tilt: 90 };
  it('centres it when nothing covers the map', () => expect(framed(at, goal, { h: 800, top: 0, bottom: 800 })).toEqual({ x: 1000, z: 2000 }));
  it('puts it above the middle when a panel covers the lower part', () => { const p = framed(at, goal, { h: 800, top: 0, bottom: 400 }); expect(p.x).toBeCloseTo(1000); expect(p.z).toBeCloseTo(2000 + 200 * ((4000 * 0.3526) / 800), 0); });
  it('follows the way the camera looks', () => { const p = framed(at, { ...goal, az: 90 }, { h: 800, top: 0, bottom: 400 }); expect(p.x).toBeLessThan(1000); expect(p.z).toBeCloseTo(2000); });
});

describe('conditions near a place: when something is wrong', () => {
  it('an old reading stays, dated, and is called old', () => { const c = card([station(T - 5 * H)], well()); expect(c.state).toBe('old'); expect(c.headline).toBe('67°F'); expect(c.warning).toBe('This station last reported 5 h ago. Conditions may have changed since.'); expect(said(c).Observed).toContain('11:51 AM MST'); });
  it('an outage names the service, and keeps the last reading with its time', () => { const c = card([station()], well('error', 3)); expect(c.state).toBe('outage'); expect(c.headline).toBe('67°F'); expect(c.warning).toBe('The National Weather Service is not answering. This is the last reading it gave, 23 min ago.'); expect(said(c).Observed).toBe('4:51 PM MST, 23 min ago'); });
  it('an outage with nothing kept says that there is nothing, not that all is well', () => { const c = card([], well('error', 3)); expect(c.state).toBe('outage'); expect(c.headline).toBe('No reading'); expect(c.warning).toMatch(/not answering, and there is no earlier reading/); });
  it('a station that has said nothing for a day has no reading, which is not an outage', () => { const c = card([], well()); expect(c.state).toBe('none'); expect(c.warning).toMatch(/no weather station has reported/i); });
  it('is offered only where the feed runs, so switching the feed off takes the panel away', () => { expect(stationTopic(live([], undefined)).on()).toBe(false); expect(stationTopic(live([], well())).on()).toBe(true); expect(stationTopic(live([], well('error', 1))).on()).toBe(true); });
});

describe('conditions near a place: recovery', () => {
  it('is said once, when readings come back after an outage', () => {
    const r = new Returns(); expect(r.see('a', 'current', NOW)).toBe(false); expect(r.see('a', 'outage', NOW + MIN)).toBe(false); expect(r.see('a', 'current', NOW + 5 * MIN)).toBe(true);
    expect(r.see('a', 'current', NOW + 5.5 * MIN)).toBe(true); expect(r.see('a', 'current', NOW + 7 * MIN)).toBe(false);
  });
  it('is not said when the service answers but the station is still quiet', () => { const r = new Returns(); r.see('a', 'outage', NOW); expect(r.see('a', 'none', NOW + MIN)).toBe(false); expect(r.see('a', 'old', NOW + 2 * MIN)).toBe(false); });
});

describe('which city a place is in', () => {
  it('names the city of a Phoenix village', () => { expect(cityLine('Central City')).toBe('Central City, Phoenix'); expect(cityLine('Mesa')).toBe('Mesa'); });
  it('does not repeat the name of a place that is itself an area', () => { expect(whereabouts({ name: 'Encanto', kind: 'City or neighborhood' }, 'Encanto')).toBe('Part of Phoenix'); expect(whereabouts({ name: 'Mesa', kind: 'City or neighborhood' }, 'Mesa')).toBe('City or neighborhood'); expect(whereabouts({ name: 'Encanto Park', kind: 'Park' }, 'Encanto')).toBe('Encanto, Phoenix'); });
  it('does not guess outside every limit', () => expect(cityLine(null)).toBe('Outside city limits'));
  it('knows every village on the map', () => { const f = JSON.parse(readFileSync(join(CITY_DIR, 'areas.geojson'), 'utf8')).features as { properties: { name: string; source: string } }[]; expect([...CITY.parts!.Phoenix].sort()).toEqual(f.filter((x) => x.properties.source === 'City of Phoenix').map((x) => x.properties.name).sort()); });
});

describe('the weather in the header', () => {
  const MODEL = { tempC: 13.3, text: 'Cloudy', wx: 'cloudy', windMps: 7, windDir: 180 };
  const header = (e: Entity[], h?: SourceHealth, now = NOW) => headerWeather(live(e, h), MODEL, now);
  it('is what the station measured, the same reading the panel gives', () => expect(header([station()], well())).toEqual({ tempC: 19.4, text: 'Clear', windMps: 2.1, windDir: undefined }));
  it('is the model when the reading is over two hours old, and not a moment before', () => { expect(header([station()], well(), T + 2 * H)?.tempC).toBe(19.4); expect(header([station()], well(), T + 2 * H + 1)).toBe(MODEL); });
  it('keeps a reading that is still fresh when the service stops answering', () => expect(header([station()], well('error', 5))?.tempC).toBe(19.4));
  it('is the model when the station gave no temperature, or there is no station', () => { expect(header([station(T, { sky: 'Clear', windMps: 2 })], well())).toBe(MODEL); expect(header([], well())).toBe(MODEL); expect(header([])).toBe(MODEL); });
  it('takes from the model only what the station left out', () => expect(header([station(T, { tempC: 19.4 })], well())).toEqual({ tempC: 19.4, text: 'Cloudy', windMps: 7, windDir: 180 }));
  it('never puts the direction of the model on the wind of the station', () => expect(header([station(T, { tempC: 19.4, windMps: 6 })], well())).toMatchObject({ windMps: 6, windDir: undefined }));
  it('works before the model has answered', () => { expect(headerWeather(live([station()], well()), undefined, NOW)?.tempC).toBe(19.4); expect(headerWeather(live([], well()), undefined, NOW)).toBeUndefined(); });
});
