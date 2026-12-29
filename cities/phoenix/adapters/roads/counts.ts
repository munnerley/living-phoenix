import { defineAdapter, localDate, plain, type AdapterContext } from '../../../../server/src/core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';
import { layerRows, type Row } from './_arcgis.ts';
import { street } from './phoenix-streets.ts';

/** How many vehicles a day were counted on a street, by the cities of Phoenix and Tempe. Each is a record of a day or two when tubes lay across the road: nothing here is live, and bicycles are not counted apart. */
const DAY = 864e5, YEARS = 6, PHX = 'phoenix-traffic-counts', TMP = 'tempe-traffic-counts';
const WAY: Record<string, string> = { NB: 'Northbound', SB: 'Southbound', EB: 'Eastbound', WB: 'Westbound' }, way = (s: unknown) => { const w = plain(s, 20); return WAY[w] ?? w.replace(/ Bound$/, 'bound'); };
const entity = (id: string, source: string, label: string, at: [number, number], t: number, parts: [string, number][]): Entity => ({
  id, kind: 'sensor', source, basis: 'historical', label, lat: at[0], lon: at[1], t,
  props: { counted: localDate(t), readings: [...(parts.length > 1 ? [['Vehicles', parts.reduce((s, p) => s + p[1], 0)] as [string, number]] : []), ...parts].map(([name, v]) => ({ name, value: Math.round(v).toLocaleString('en-US'), unit: 'a day' })) },
});

/** One place for each street at each cross street, with its newest count. Each direction is a row of its own. */
export function phoenixCounts(rows: Row[], now = Date.now()): Entity[] {
  const by = new Map<string, Row[]>();
  for (const r of rows) { const a = r.a; if (!a.STREET || !(a.VOLUME > 0) || !(a.COUNTDATE > now - YEARS * 366 * DAY) || a.COUNTDATE > now) continue; const k = `${a.STREET}|${a.CROSSSTREET ?? ''}|${Math.round(r.at[0] * 500)}`; (by.get(k) ?? by.set(k, []).get(k)!).push(r); }
  const out = new Map<string, Entity>();
  for (const l of by.values()) {
    const last = l.reduce((b, r) => (r.a.COUNTDATE > b.a.COUNTDATE ? r : b)).a, mine = l.filter((r) => r.a.ID === last.ID && r.a.COUNTDATE === last.COUNTDATE), parts = new Map<string, number>(); for (const r of mine) parts.set(way(r.a.DIRECTION), r.a.VOLUME);
    const mean = (i: 0 | 1) => mine.reduce((s, r) => s + r.at[i], 0) / mine.length, id = `${PHX}:${last.ID}:${street(last.STREET).toLowerCase().replace(/\W+/g, '-')}`;
    out.set(id, entity(id, PHX, `${street(last.STREET)}${last.CROSSSTREET ? ` at ${street(last.CROSSSTREET)}` : ''}`, [mean(0), mean(1)], last.COUNTDATE, [...parts]));
  }
  return [...out.values()];
}

/** Tempe keeps the places in one table and the days in another; `site_name` joins them. */
export function tempeCounts(places: any, days: any): Entity[] {
  if (!Array.isArray(places?.features) || !Array.isArray(days?.features)) throw new Error('unexpected answer');
  const at = new Map<string, [number, number]>(); for (const { attributes: a } of places.features) if (a?.site_name && inBounds(a.latitude, a.longitude)) at.set(a.site_name, [a.latitude, a.longitude]);
  const out = new Map<string, Entity>();
  for (const { attributes: a } of [...days.features].sort((x, y) => (x.attributes?.study_date_one ?? 0) - (y.attributes?.study_date_one ?? 0))) {
    const p = at.get(a?.site_name), parts = ([[way(a?.direction_one), a?.direction_one_adt], [way(a?.direction_two), a?.direction_two_adt]] as [string, number][]).filter(([n, v]) => n && v > 0); if (!p || !a.study_date_one || !parts.length) continue;
    const id = `${TMP}:${String(a.site_name).toLowerCase().replace(/\W+/g, '-')}`; out.set(id, entity(id, TMP, `${street(a.street_name)}, ${street(a.street_from)} to ${street(a.street_to)}`, p, a.study_date_one, parts));
  }
  return [...out.values()];
}

const TEMPE = 'https://services.arcgis.com/lQySeXwbBg53XWDi/arcgis/rest/services/Traffic_Count_Segments_and_Volumes_(Public_View)/FeatureServer/';
const table = (ctx: Pick<AdapterContext, 'json'>, layer: number, fields: string) => ctx.json(`${TEMPE}${layer}/query?${new URLSearchParams({ where: '1=1', outFields: fields, returnGeometry: 'false', resultRecordCount: '2000', f: 'json' })}`);
export default defineAdapter([
  {
    id: PHX, intervalMs: 24 * 3600e3, staleAfterMs: 4 * DAY,
    async poll(ctx) { const now = Date.now(); ctx.setEntities(phoenixCounts(await layerRows(ctx, 'https://maps.phoenix.gov/pub/rest/services/Public/STR_TrafVol/MapServer/0', ['ID', 'STREET', 'CROSSSTREET', 'COUNTDATE', 'VOLUME', 'DIRECTION'], `COUNTDATE>=DATE '${localDate(now - YEARS * 365 * DAY)}'`, 'OBJECTID'), now)); },
  },
  {
    id: TMP, intervalMs: 24 * 3600e3, staleAfterMs: 4 * DAY,
    async poll(ctx) { ctx.setEntities(tempeCounts(await table(ctx, 0, 'site_name,latitude,longitude'), await table(ctx, 1, 'site_name,street_name,street_from,street_to,study_date_one,direction_one,direction_one_adt,direction_two,direction_two_adt'))); },
  },
]);
