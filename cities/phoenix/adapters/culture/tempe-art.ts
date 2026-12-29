import { defineAdapter, plain } from '../../../../server/src/core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';

/** Public art in Tempe that is still in place. The city's photographs are not shown: its license covers the list, and the pictures are of artists' work. */
const ID = 'tempe-public-art', LAYER = 'https://services.arcgis.com/lQySeXwbBg53XWDi/arcgis/rest/services/Tempe_Public_Art_(for_open_data)/FeatureServer/0/query?';
const FIELDS = ['OBJECTID', 'Category', 'Artwork_Title', 'Material', 'Artwork_Date', 'Current_Status', 'Access', 'Artist_s_', 'Artwork_Location', 'Website'];

export function artworks(d: any, now = Date.now()): Entity[] {
  if (!Array.isArray(d?.features)) throw new Error('unexpected answer' + (d?.error?.message ? ': ' + String(d.error.message).slice(0, 100) : ''));
  const out: Entity[] = [];
  for (const { attributes: a, geometry: g } of d.features) {
    const name = plain(a?.Artwork_Title, 80), by = plain(a?.Artist_s_, 80), year = +a?.Artwork_Date, site = plain(a?.Website, 200); if (!name || !/^Active/.test(a.Current_Status ?? '') || !inBounds(g?.y, g?.x)) continue;
    out.push({ id: `${ID}:${a.OBJECTID}`, kind: 'art', source: ID, basis: 'observed', label: name, lat: g.y, lon: g.x, t: now, props: { ...(by ? { artist: by } : {}), ...(year > 1800 && year < 2100 ? { year } : {}), ...(a.Material ? { material: plain(a.Material, 80) } : {}), ...(a.Artwork_Location ? { place: plain(a.Artwork_Location, 80) } : {}), ...(a.Category ? { collection: plain(a.Category, 40) } : {}), ...(a.Access === 'Limited' ? { access: 'Limited' } : {}), ...(/^https:\/\//.test(site) ? { url: site } : {}) } });
  }
  return out;
}

export default defineAdapter({
  id: ID,
  intervalMs: 24 * 3600e3,
  staleAfterMs: 4 * 864e5,
  async poll(ctx) { const l = artworks(await ctx.json(LAYER + new URLSearchParams({ where: "Current_Status LIKE 'Active%'", outFields: FIELDS.join(), outSR: '4326', resultRecordCount: '2000', f: 'json' }))); if (!l.length) throw new Error('no artworks returned'); ctx.setEntities(l); },
});
