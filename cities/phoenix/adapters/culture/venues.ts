import { defineAdapter } from '../../../../server/src/core/adapter.ts';
import { VENUES } from './_venues.ts';

const ID = 'phoenix-venues', CHECKED = Date.parse('2026-12-28T12:00:00-07:00');
/** Reads a list kept with the city and asks no one. An event that names a venue is shown there, and listed on it. */
export default defineAdapter({ id: ID, intervalMs: 4 * 60e3, async poll(ctx) { ctx.setEntities(VENUES.map((v) => ({ id: `${ID}:${v.key}`, kind: 'venue', source: ID, label: v.name, lat: v.lat, lon: v.lon, t: CHECKED, basis: 'observed', props: { venue: v.key, kind: v.kind, ...(v.site ? { site: v.site } : {}) } }))); } });
