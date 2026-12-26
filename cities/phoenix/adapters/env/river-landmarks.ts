import { defineAdapter } from '../../../../server/src/core/adapter.ts';
import { canPlace, type AccessInfo, type Landmark } from '../../../../shared/landmark.ts';
import type { Entity } from '../../../../shared/model.ts';
import { ACCESS, LANDMARKS } from './_river-places.ts';

const SALT = 'salt-river:USGS-09502000', VERDE = 'salt-river:USGS-09511300', TONTO = 'https://www.fs.usda.gov/r03/tonto/recreation/';
/**
 * Day use areas of the Tonto National Forest, at the coordinates the forest publishes on each one's page (read 25 December
 * 2026), checked against OpenStreetMap. That is the middle of the site. Where the spot at which boats reach the water is
 * known (river-landmarks.json), the place is marked there instead, and its parking lot is given apart from it. The icon
 * tells which stretch a place is on: a kayak above the mouth of the Verde, a paddleboard from there down.
 */
export const SITES: { id: string; name: string; lat: number; lon: number; page: string; icon: 'kayak' | 'paddleboard'; gauges: string[]; note?: string }[] = [
  { id: 'water-users', name: 'Water Users', lat: 33.555518, lon: -111.543833, page: 'water-users-day-use-area', icon: 'kayak', gauges: [SALT] },
  { id: 'blue-point', name: 'Blue Point', lat: 33.555298, lon: -111.573748, page: 'blue-point-day-use-area', icon: 'kayak', gauges: [SALT] },
  { id: 'pebble-beach', name: 'Pebble Beach', lat: 33.552669, lon: -111.574027, page: 'pebble-beach-day-use-area', icon: 'kayak', gauges: [SALT] },
  { id: 'goldfield', name: 'Goldfield', lat: 33.553663, lon: -111.621131, page: 'goldfield-day-use-area', icon: 'kayak', gauges: [SALT] },
  { id: 'coon-bluff', name: 'Coon Bluff', lat: 33.546914, lon: -111.644048, page: 'raccoon-bluff-day-use-area', icon: 'kayak', gauges: [SALT], note: 'The Forest Service now lists this site as Raccoon Bluff.' },
  { id: 'phon-d-sutton', name: 'Phon D. Sutton', lat: 33.546971, lon: -111.657151, page: 'phon-d-sutton-day-use-area', icon: 'paddleboard', gauges: [SALT, VERDE], note: 'The Verde joins the Salt just below this site.' },
  { id: 'granite-reef', name: 'Granite Reef', lat: 33.513783, lon: -111.682901, page: 'granite-reef-day-use-area', icon: 'paddleboard', gauges: [SALT, VERDE] },
];
export const places = (): Entity[] => SITES.map((s) => { const a = ACCESS.find((x) => x.id === s.id), at = a?.shore ?? s; return { id: 'river-landmarks:site-' + s.id, kind: 'place', source: 'river-landmarks', basis: 'observed', label: s.name, lat: at.lat, lon: at.lon, t: Date.UTC(2026, 11, 25), props: { icon: s.icon, gauges: s.gauges, wx: 'corridor', ...(s.note ? { note: s.note } : {}), ...(a ? { access: { shoreM: a.shore?.accuracyM ?? null, parking: a.parking, note: a.note } satisfies AccessInfo } : {}), url: TONTO + s.page } }; });

/** Named places on the Lower Salt River, from river-landmarks.json. One that nothing locates is kept in the file and not published. */
const icon = (l: Pick<Landmark, 'kind' | 'private'>) => (l.kind !== 'access' ? l.kind : l.private ? 'ramp' : 'kayak');
export const entities = (list: Landmark[]): Entity[] => list.filter(canPlace).map(({ lat, lon, ...l }) => ({
  id: 'river-landmarks:' + l.id, kind: 'place', source: 'river-landmarks', basis: l.status === 'verified' ? 'observed' : 'estimated', label: l.name, lat, lon, t: Date.parse(`${l.verified}T12:00:00-07:00`), props: { icon: icon(l), far: 12, landmark: l },
}));

/** It reads a file kept with the city and asks no one. Under five minutes, so that a restart reads the file again: the server starts a slower feed from what it last had. */
export default defineAdapter({ id: 'river-landmarks', intervalMs: 4 * 60e3, async poll(ctx) { ctx.setEntities([...places(), ...entities(LANDMARKS)]); } });
