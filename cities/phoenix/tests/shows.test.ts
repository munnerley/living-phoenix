import { describe, expect, it } from 'vitest';
import ticketmaster, { shows } from '../adapters/culture/ticketmaster.ts';
import { VENUES } from '../adapters/culture/_venues.ts';
import { loadStands } from '../../../server/src/adapters/air/_stands.ts';
import { CITY } from '../../../shared/city.ts';
import { inBounds } from '../../../shared/model.ts';

const now = Date.parse('2026-12-28T18:00:00-07:00');
const show = (o: any = {}, start: any = { dateTime: '2026-12-30T03:00:00Z', localDate: '2026-12-29' }) => ({ id: 'x1', name: 'The Headliners', url: 'https://www.ticketmaster.com/event/x1', dates: { start, status: { code: 'onsale' } }, classifications: [{ segment: { name: 'Music' }, genre: { name: 'Rock' } }], _embedded: { venues: [{ name: 'Crescent Ballroom' }], attractions: [{ name: 'The Headliners' }, { name: 'The Openers' }] }, ...o });
describe('shows from Ticketmaster', () => {
  it('stand at their venue, with who plays and when', () => expect(shows([show()], now)).toMatchObject([{ kind: 'concert', basis: 'scheduled', title: 'The Headliners', place: 'Crescent Ballroom', start: Date.parse('2026-12-29T20:00:00-07:00'), url: 'https://www.ticketmaster.com/event/x1', props: { venue: 'crescent', acts: ['The Headliners', 'The Openers'], genre: 'Rock' } }]));
  it('have only a day while the hour is not set', () => expect(shows([show({}, { localDate: '2026-12-31', timeTBA: true })], now)).toMatchObject([{ start: Date.parse('2026-12-31T00:00:00-07:00'), props: { allDay: true } }]));
  it('leave out what is called off, over, far ahead, elsewhere or only parking', () => { for (const o of [{ dates: { start: { dateTime: '2026-12-30T03:00:00Z' }, status: { code: 'cancelled' } } }, { _embedded: { venues: [{ name: 'A Bar Nobody Knows' }] } }, { name: 'The Headliners Parking' }, { dates: { start: { dateTime: '2026-12-01T03:00:00Z' } } }, { dates: { start: { dateTime: '2027-06-01T03:00:00Z' } } }, { dates: {} }, { _embedded: undefined }, { id: undefined }]) expect(shows([show(o)], now)).toEqual([]); });
  it('list a show once, and link to no other site', () => { expect(shows([show(), show({ id: 'x2' })], now)).toHaveLength(1); expect(shows([show({ url: 'https://ticketmaster.com.example.org/x' })], now)[0].url).toBeUndefined(); });
  it('take an empty list and nonsense', () => { expect(shows([], now)).toEqual([]); expect(shows([null, {}, 7], now)).toEqual([]); });
  it('are not asked for without a key', () => expect(ticketmaster.requires).toEqual(['TICKETMASTER_API_KEY']));
});
it('every stage links to a page of its own over https', () => { const sites = VENUES.filter((v) => v.site); expect(sites.length).toBeGreaterThan(35); for (const v of sites) expect(new URL(v.site!).protocol).toBe('https:'); });
it('the airfields and the stands are on the map', () => {
  expect(CITY.airfields!.length).toBeLessThanOrEqual(16); for (const f of CITY.airfields!) for (const [lat, lon] of f.line) expect(inBounds(lat, lon)).toBe(true);
  const s = loadStands(); expect(s.length).toBeGreaterThan(110); for (const [, lat, lon, h] of s) { expect(inBounds(lat, lon)).toBe(true); expect(h).toBeGreaterThanOrEqual(0); expect(h).toBeLessThan(360); } expect(new Set(s.map((x) => x[0])).has('A22')).toBe(true);
});
